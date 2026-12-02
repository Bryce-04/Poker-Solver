"""The river library (apps/web/src/data/river-library/) is well formed, chains off the turn library, and is still what the solver gives."""

import json
import sys
from pathlib import Path

import pytest

API = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(API / "scripts"))

from make_flop_library import BOARDS, MATCHUPS, STACK_BB, ranges  # noqa: E402
from make_river_library import solve_river  # noqa: E402
from make_turn_library import LINES, after_line, solve_turn_with_trainer  # noqa: E402
from poker_solver.cards import parse_card  # noqa: E402
from poker_solver.range_cfr import RangeCfrTrainer, RangeSpotConfig  # noqa: E402

DATA = API.parent / "web" / "src" / "data"


@pytest.fixture(scope="module")
def library() -> dict:
    return json.loads((DATA / "river-library" / "btn-bb.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def turns() -> dict:
    return json.loads((DATA / "turn-library" / "btn-bb.json").read_text(encoding="utf-8"))


def test_every_flop_line_and_turn_line_has_a_river_solved_to_the_target(library):
    assert library["worstExploitabilityPct"] <= 0.5 + 1e-9
    seen = [(" ".join(b["flop"]), b["flopLine"], b["line"]) for b in library["boards"]]
    assert seen == [(flop, fl, tl) for flop in BOARDS for fl in LINES for tl in LINES]


def test_a_river_follows_a_turn_the_turn_library_has_and_leaves_the_pot_both_lines_make(library, turns):
    matchup = next(m for m in MATCHUPS if m.id == "btn-bb")
    by_key = {(tuple(t["flop"]), t["line"]): t for t in turns["boards"]}
    for r in library["boards"]:
        turn = by_key[(tuple(r["flop"]), r["flopLine"])]
        assert r["board"][:4] == turn["board"] and len(r["board"]) == 5 and len(set(r["board"])) == 5
        pot, stack = after_line(LINES[r["flopLine"]], matchup.pot_bb, STACK_BB)
        pot, stack = after_line(LINES[r["line"]], pot, stack)
        assert (r["potBb"], r["stackBb"]) == (round(pot, 3), round(stack, 3))
        # Narrowed again by the turn line: nobody gains a hand the turn's range did not hold.
        assert set(r["oop"]) <= set(turn["oop"]) and set(r["ip"]) <= set(turn["ip"])


def test_every_row_is_a_distribution_and_no_combo_uses_a_board_card(library):
    for b in library["boards"]:
        cards = set(b["board"])
        assert {"root", "check"} <= set(b["nodes"])
        for name, node in b["nodes"].items():
            combos = b["oop"] if node["player"] == 0 else b["ip"]
            assert len(node["p"]) == len(combos), (b["board"], name)
            used = {c[:2] for c in combos} | {c[2:] for c in combos}
            assert not cards & used
            for row in node["p"]:
                assert len(row) == len(node["actions"]) and all(0 <= x <= 100 for x in row)
                assert abs(sum(row) - 100) <= len(row)


def test_a_river_still_solves_to_what_is_shipped(library):
    """Catches a solver, range or menu change the library was not regenerated for (floats may differ by a point)."""
    matchup = next(m for m in MATCHUPS if m.id == "btn-bb")
    shipped = next(b for b in library["boards"] if b["flopLine"] == "bet_small-call" and b["line"] == "check-check")
    flop_text = " ".join(shipped["flop"])
    oop_range, ip_range = ranges(matchup)
    flop_trainer = RangeCfrTrainer(
        RangeSpotConfig(
            board=tuple(parse_card(c) for c in shipped["flop"]),
            pot_bb=matchup.pot_bb,
            effective_stack_bb=STACK_BB,
            range0=oop_range,
            range1=ip_range,
        )
    )
    flop_trainer.train_until(0.5, 250)
    turn_trainer, turn = solve_turn_with_trainer(flop_text, "bet_small-call", flop_trainer, matchup.pot_bb, STACK_BB)
    fresh = solve_river(turn["board"], "bet_small-call", "check-check", turn_trainer, turn["potBb"], turn["stackBb"])
    assert fresh["board"] == shipped["board"], "the river card draw changed: regenerate the river library"
    assert fresh["oop"] == shipped["oop"] and fresh["ip"] == shipped["ip"]
    for name, node in shipped["nodes"].items():
        assert fresh["nodes"][name]["actions"] == node["actions"], "stale: run `python scripts/make_river_library.py`"
        worst = max(abs(a - b) for r, s in zip(node["p"], fresh["nodes"][name]["p"]) for a, b in zip(r, s))
        assert worst <= 3, f"{name}: a strategy moved by {worst} points; regenerate the river library"
