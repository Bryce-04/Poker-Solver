"""The turn library (apps/web/src/data/turn-library/) is well formed, narrowed by the flop line, and still what the solver gives."""

import json
import sys
from pathlib import Path

import pytest

API = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(API / "scripts"))

from make_flop_library import BOARDS, MATCHUPS, STACK_BB, ranges  # noqa: E402
from make_turn_library import LINES, after_line, solve_turn  # noqa: E402
from poker_solver.cards import parse_card  # noqa: E402
from poker_solver.range_cfr import RangeCfrTrainer, RangeSpotConfig  # noqa: E402

LIBRARY = API.parent / "web" / "src" / "data" / "turn-library" / "btn-bb.json"


@pytest.fixture(scope="module")
def library() -> dict:
    return json.loads(LIBRARY.read_text(encoding="utf-8"))


def test_every_flop_has_every_line_solved_to_the_target(library):
    assert library["worstExploitabilityPct"] <= 0.5 + 1e-9
    seen = [(" ".join(b["flop"]), b["line"]) for b in library["boards"]]
    assert seen == [(flop, line) for flop in BOARDS for line in LINES]


def test_a_turn_is_the_flop_plus_one_new_card_with_the_pot_the_line_leaves(library):
    matchup = next(m for m in MATCHUPS if m.id == "btn-bb")
    for b in library["boards"]:
        assert b["board"][:3] == b["flop"] and len(b["board"]) == 4 and len(set(b["board"])) == 4
        pot, stack = after_line(LINES[b["line"]], matchup.pot_bb, STACK_BB)
        assert (b["potBb"], b["stackBb"]) == (round(pot, 3), round(stack, 3))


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


def test_the_flop_line_narrows_the_ranges(library):
    """The point of a turn library: the turn's ranges are the flop's, narrowed by how each player played the flop."""
    flops = {
        " ".join(b["board"]): b
        for b in json.loads((API.parent / "web" / "src" / "data" / "flop-library" / "btn-bb.json").read_text())["boards"]
    }
    for t in library["boards"]:
        flop = flops[" ".join(t["flop"])]
        assert len(t["ip"]) < len(flop["ip"]), (t["flop"], t["line"])
        assert len(t["oop"]) <= len(flop["oop"]), (t["flop"], t["line"])
        # Every combo left is one the flop range held (a hand cannot appear from nowhere).
        assert set(t["ip"]) <= set(flop["ip"]) and set(t["oop"]) <= set(flop["oop"])


def test_a_turn_still_solves_to_what_is_shipped(library):
    """Catches a solver, range or menu change the library was not regenerated for (floats may differ by a point)."""
    matchup = next(m for m in MATCHUPS if m.id == "btn-bb")
    shipped = next(b for b in library["boards"] if b["line"] == "bet_small-call")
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
    fresh = solve_turn(flop_text, "bet_small-call", flop_trainer, matchup.pot_bb, STACK_BB)
    assert fresh["board"] == shipped["board"], "the turn card draw changed: regenerate the turn library"
    assert fresh["oop"] == shipped["oop"] and fresh["ip"] == shipped["ip"]
    for name, node in shipped["nodes"].items():
        assert fresh["nodes"][name]["actions"] == node["actions"], "stale: run `python scripts/make_turn_library.py`"
        worst = max(abs(a - b) for r, s in zip(node["p"], fresh["nodes"][name]["p"]) for a, b in zip(r, s))
        assert worst <= 3, f"{name}: a strategy moved by {worst} points; regenerate the turn library"
