"""The flop library (apps/web/src/data/flop-library/) is well formed, and a board still solves to what is shipped."""

import json
import sys
from pathlib import Path

import pytest

API = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(API / "scripts"))

from make_flop_library import BOARDS, MATCHUPS, solve_board  # noqa: E402

LIBRARY = API.parent / "web" / "src" / "data" / "flop-library"


def load(matchup_id: str) -> dict:
    return json.loads((LIBRARY / f"{matchup_id}.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("matchup", MATCHUPS, ids=lambda m: m.id)
def test_every_matchup_has_every_board_solved_to_the_target(matchup):
    lib = load(matchup.id)
    assert [" ".join(b["board"]) for b in lib["boards"]] == BOARDS
    assert (lib["oop"], lib["ip"], lib["potBb"]) == (matchup.oop.value, matchup.ip.value, matchup.pot_bb)
    assert lib["worstExploitabilityPct"] <= 0.5 + 1e-9


@pytest.mark.parametrize("matchup", MATCHUPS, ids=lambda m: m.id)
def test_every_row_is_a_distribution_over_the_node_actions(matchup):
    for board in load(matchup.id)["boards"]:
        cards = set(board["board"])
        assert {"root", "check"} <= set(board["nodes"])
        for name, node in board["nodes"].items():
            combos = board["oop"] if node["player"] == 0 else board["ip"]
            assert len(node["p"]) == len(combos), (board["board"], name)
            used = {c[:2] for c in combos} | {c[2:] for c in combos}
            assert not cards & used, "a combo uses a board card"
            for row in node["p"]:
                assert len(row) == len(node["actions"])
                assert all(0 <= x <= 100 for x in row)
                assert abs(sum(row) - 100) <= len(row), (board["board"], name, row)  # whole-percent rounding


@pytest.mark.parametrize("matchup", MATCHUPS, ids=lambda m: m.id)
def test_a_facing_bet_node_exists_for_each_bet_the_root_makes(matchup):
    for board in load(matchup.id)["boards"]:
        bets = [a for a in board["nodes"]["root"]["actions"] if a.startswith("bet_") or a == "all_in"]
        assert bets and all(a in board["nodes"] for a in bets)
        assert all(board["nodes"][a]["player"] == 1 for a in bets)


def test_a_board_still_solves_to_what_is_shipped():
    """Catches a solver, range or menu change the library was not regenerated for (floats may differ by a point)."""
    matchup = next(m for m in MATCHUPS if m.id == "sb-bb")
    shipped = load("sb-bb")["boards"][0]
    fresh = solve_board(matchup, BOARDS[0])
    assert fresh["oop"] == shipped["oop"] and fresh["ip"] == shipped["ip"]
    for name, node in shipped["nodes"].items():
        assert fresh["nodes"][name]["actions"] == node["actions"], (
            "the flop library is stale: run `python scripts/make_flop_library.py` in apps/api"
        )
        worst = max(abs(a - b) for r, s in zip(node["p"], fresh["nodes"][name]["p"]) for a, b in zip(r, s))
        assert worst <= 3, f"{name}: a strategy moved by {worst} points; regenerate the flop library"
