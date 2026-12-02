"""Builds the flop library: a pre-solved strategy for EVERY hand on many flops, for several matchups.

Run from apps/api with the project venv active (all matchups take a while; start with --boards 2):

    python scripts/make_flop_library.py                       # every matchup, every board
    python scripts/make_flop_library.py --matchup co-bb --boards 2

Where the Drill deck (make_drill_deck.py) keeps six dealt hands per board, this keeps the solver's mix for every
live combo of both players at the decisions a learner meets first on the flop:

  root         the out-of-position player acts first (check, or one of the bet sizes)
  check        the in-position player after a check
  bet_*        the in-position player facing each bet size at the root

That is enough to deal ANY hand onto a solved flop (the practice table continues a hand it dealt, the bot's
first-flop action is drawn from its own strategy for its actual cards) and to ask many more distinct
questions than the Drill's 72. One file per matchup is written to apps/web/src/data/flop-library/, with
probabilities as whole percents (the grading only looks at 10% and 40%). Deterministic: the same code gives
the same library. Ranges are the repo's approximate reference charts (preflop_ranges.py), single-raised pots
at 100bb.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from poker_solver.cards import parse_card
from poker_solver.combos import combo_key
from poker_solver.range_cfr import RangeCfrTrainer, RangeSpotConfig
from poker_solver_schema import Position

from app.preflop_ranges import call_vs_3bet_range, defend_range, open_range, three_bet_range

STACK_BB = 97.5
TARGET_EXPLOITABILITY_PCT = 0.5
MAX_ITERATIONS = 250

# The Drill's twelve, then twelve more: dry and wet, paired, monotone, low connected, broadway, ace and king high.
BOARDS = [
    "Ks 7h 2d", "Ah 8c 3s", "Qd Jh 4c", "9s 8s 6d", "Td 5h 5c", "Kh Qh 3h",
    "7c 6d 2s", "Ac Kd 9h", "Jc 9d 4d", "Qs 5c 2c", "8h 7d 3c", "Th 9h 5s",
    "As Qs 7d", "Kc Jd 5h", "Qh 9c 2d", "Jh Ts 8s", "9d 9c 4h", "6s 5s 4h",
    "Ad 5d 2c", "Kd 8d 4s", "Th 7h 3d", "Qc Tc 6h", "8s 4c 4d", "Jd 6c 3h",
]


@dataclass(frozen=True)
class Matchup:
    """A single-raised pot: `opener` raised first in and `defender` called. Ids read opener-defender ("utg-bb")."""

    id: str
    name: str
    opener: Position
    defender: Position
    oop: Position  # acts first on the flop (whichever of the two sits earlier in the order after the button)
    ip: Position
    pot_bb: float
    # A 3-bet pot: the defender 3-bet and the opener called (so the opener holds its call-a-3-bet range and the defender its
    # 3-betting range, `THREE_BET_TO` is in from each side, and the stacks are shallower).
    three_bet: bool = False
    stack_bb: float = STACK_BB


# The pot is the open (2.5bb) from both players plus the blinds that folded: the SB's 0.5bb when the BB defends against
# a CO, BTN, HJ or UTG open (5.5); no dead money when the SB opens and the BB defends (5.0); the BB's 1bb when the SB
# defends (6.0); both blinds (1.5bb) when the BTN defends against an HJ or CO open (6.5). The BB is out of position against
# everyone, the SB against everyone but the BB, and an earlier seat against the BTN.
MATCHUPS = [
    Matchup("btn-bb", "BB vs BTN, single-raised pot", Position.BTN, Position.BB, Position.BB, Position.BTN, 5.5),
    Matchup("co-bb", "BB vs CO, single-raised pot", Position.CO, Position.BB, Position.BB, Position.CO, 5.5),
    Matchup("sb-bb", "SB vs BB, single-raised pot", Position.SB, Position.BB, Position.SB, Position.BB, 5.0),
    Matchup("utg-bb", "BB vs UTG, single-raised pot", Position.UTG, Position.BB, Position.BB, Position.UTG, 5.5),
    Matchup("hj-bb", "BB vs HJ, single-raised pot", Position.HJ, Position.BB, Position.BB, Position.HJ, 5.5),
    Matchup("hj-btn", "HJ vs BTN, single-raised pot", Position.HJ, Position.BTN, Position.HJ, Position.BTN, 6.5),
    Matchup("co-btn", "CO vs BTN, single-raised pot", Position.CO, Position.BTN, Position.CO, Position.BTN, 6.5),
    Matchup("co-sb", "SB vs CO, single-raised pot", Position.CO, Position.SB, Position.SB, Position.CO, 6.0),
    Matchup("btn-sb", "SB vs BTN, single-raised pot", Position.BTN, Position.SB, Position.SB, Position.BTN, 6.0),
]


THREE_BET_TO = 9.0  # lib/practiceTable.ts's THREE_BET_TO: what the 3-bettor has in, and what the opener calls


def three_bet_version(m: Matchup) -> Matchup:
    """The same two players after a 3-bet and a call. Blinds that folded are dead money: the SB's 0.5bb and the BB's 1bb unless
    that seat is one of the two."""
    dead = (0.5 if Position.SB not in (m.opener, m.defender) else 0.0) + (1.0 if Position.BB not in (m.opener, m.defender) else 0.0)
    return Matchup(
        f"{m.id}-3b",
        m.name.replace("single-raised pot", "3-bet pot"),
        m.opener,
        m.defender,
        m.oop,
        m.ip,
        2 * THREE_BET_TO + dead,
        three_bet=True,
        stack_bb=100.0 - THREE_BET_TO,
    )


def ranges(m: Matchup) -> tuple[dict, dict]:
    """(out of position, in position). Single-raised: the opener has the open range and the defender defends against that
    opener. 3-bet pot: the opener has called a 3-bet and the defender has made one."""
    if m.three_bet:
        opened, defended = call_vs_3bet_range(m.opener, m.defender), three_bet_range(m.opener, m.defender)
    else:
        opened, defended = open_range(m.opener), defend_range(m.opener, m.defender)
    return (opened, defended) if m.oop == m.opener else (defended, opened)


# ...and the same nine pairs after a 3-bet.
MATCHUPS = MATCHUPS + [three_bet_version(m) for m in MATCHUPS]


def rows(trainer: RangeCfrTrainer, history: tuple[str, ...], player: int) -> dict:
    actions, strategy = trainer.average_strategy(history)
    return {
        "player": player,
        "actions": list(actions),
        "p": np.rint(np.asarray(strategy) * 100).astype(int).tolist(),
    }


def solve_board(m: Matchup, board_text: str) -> dict:
    board = tuple(parse_card(c) for c in board_text.split())
    oop_range, ip_range = ranges(m)
    trainer = RangeCfrTrainer(
        RangeSpotConfig(board=board, pot_bb=m.pot_bb, effective_stack_bb=m.stack_bb, range0=oop_range, range1=ip_range)
    )
    exploitability = trainer.train_until(TARGET_EXPLOITABILITY_PCT, MAX_ITERATIONS)
    root_actions, _ = trainer.average_strategy(())
    nodes = {"root": rows(trainer, (), 0), "check": rows(trainer, ("check",), 1)}
    for action in root_actions:
        if action.startswith("bet_") or action == "all_in":
            nodes[action] = rows(trainer, (action,), 1)
    return {
        "board": board_text.split(),
        "exploitabilityPct": round(float(exploitability), 3),
        "oop": [combo_key(c) for c in trainer.combos[0]],
        "ip": [combo_key(c) for c in trainer.combos[1]],
        "nodes": nodes,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--matchup", choices=[m.id for m in MATCHUPS], help="only this one (default: all)")
    ap.add_argument("--boards", type=int, default=len(BOARDS), help="only the first N boards")
    args = ap.parse_args()

    out_dir = Path(__file__).resolve().parents[2] / "web" / "src" / "data" / "flop-library"
    out_dir.mkdir(parents=True, exist_ok=True)
    for m in MATCHUPS:
        if args.matchup and m.id != args.matchup:
            continue
        started = time.perf_counter()
        boards = []
        for text in BOARDS[: args.boards]:
            t0 = time.perf_counter()
            boards.append(solve_board(m, text))
            print(
                f"{m.id} {text}: exploitability {boards[-1]['exploitabilityPct']:.2f}% of pot, "
                f"{time.perf_counter() - t0:.1f}s",
                flush=True,
            )
        library = {
            "id": m.id,
            "name": m.name,
            "oop": m.oop.value,
            "ip": m.ip.value,
            "potBb": m.pot_bb,
            "stackBb": m.stack_bb,
            "worstExploitabilityPct": max(b["exploitabilityPct"] for b in boards),
            "boards": boards,
        }
        path = out_dir / f"{m.id}.json"
        path.write_text(json.dumps(library, separators=(",", ":")) + "\n")
        print(
            f"wrote {path.name}: {len(boards)} boards, {path.stat().st_size / 1e6:.2f} MB, "
            f"{time.perf_counter() - started:.0f}s",
            flush=True,
        )


if __name__ == "__main__":
    sys.exit(main())
