"""The rank formula (app/rank.py), pure: no database. The shared fixtures are also run by
apps/web/src/lib/rank.test.ts, so the Python and TypeScript formulas cannot drift apart."""

import json
from pathlib import Path

import pytest

from app import rank
from app.rank import Decision, ranked_snapshot, rank_snapshot

FIXTURES = json.loads((Path(__file__).parents[3] / "apps/web/src/data/rank.fixtures.json").read_text())["cases"]


def _decisions(case):
    return [Decision(d["source"], d["spotId"], d["points"], d["at"], d["id"]) for d in case["decisions"]]


@pytest.mark.parametrize("case", FIXTURES, ids=[c["name"] for c in FIXTURES])
def test_shared_fixtures(case):
    snap = (ranked_snapshot if case.get("rankedOnly") else rank_snapshot)(_decisions(case))
    want = case["expected"]
    assert snap["tier"] == want["tier"]
    assert snap["form"] == want["form"]
    assert snap["counted"] == want["counted"]
    assert snap["placement"]["done"] == want["placementDone"]
    assert (snap["next"] or {}).get("tier") == want["nextTier"]
    assert (snap["next"] or {}).get("form_needed") == want["nextFormNeeded"]
    assert snap["recent_form"] == want["recentForm"]


def _d(i, points, source="drill", spot=None, at=None):
    return Decision(source, spot or f"s{i}", points, at if at is not None else 1_000 * i, f"id{i:04d}")


def test_placement_needs_twenty_counted_decisions():
    assert rank_snapshot([_d(i, 1) for i in range(19)])["tier"] is None
    assert rank_snapshot([_d(i, 1) for i in range(20)])["tier"] == "diamond"


def test_unknown_source_never_counts():
    assert rank_snapshot([_d(i, 1, source="lesson") for i in range(30)])["counted"] == 0


def test_a_repeat_the_same_day_is_dropped_but_the_next_day_counts():
    day = rank.DAY_MS
    snap = rank_snapshot([_d(0, 1, spot="x", at=0), _d(1, 1, spot="x", at=5_000), _d(2, 1, spot="x", at=day + 1)])
    assert snap["counted"] == 2


def test_form_rounds_half_up_not_to_even():
    # 1 of 8 weighted points is 12.5 exactly: half up gives 12.5; the point is that .x5 ties round up.
    assert rank._round1(0.25) == 0.3
    assert rank._round1(0.35) == 0.4  # 0.35 is 0.34999... in binary, so this pins the (x*10+0.5) form
    assert rank._round1(2.5) == 2.5


def test_the_trend_holds_at_most_twenty_points():
    snap = rank_snapshot([_d(i, 1) for i in range(60)])
    assert len(snap["recent_form"]) == rank.RECENT_POINTS


def test_tiers_are_in_order_and_start_at_zero():
    floors = [f for _, f in rank.TIERS]
    assert floors[0] == 0.0 and floors == sorted(floors)


def test_a_ranked_decision_counts_in_full():
    assert rank.SOURCE_WEIGHT["ranked"] == 1.0
    snap = rank_snapshot([_d(i, 1, source="ranked") for i in range(20)])
    assert snap["tier"] == "diamond" and snap["counted"] == 20


def test_the_once_a_day_rule_is_per_source():
    same = dict(spot="s", at=1_000)
    practised = _d(0, 1, source="table", **same)
    ranked = _d(1, 1, source="ranked", **same)
    assert rank_snapshot([practised, ranked])["counted"] == 2  # not cancelled by the morning's practice
    assert rank_snapshot([_d(0, 1, source="ranked", **same), _d(1, 1, source="ranked", **same)])["counted"] == 1


def test_the_ranked_only_rating_ignores_everything_else():
    mixed = [_d(i, 0, source="ranked") for i in range(20)] + [_d(100 + i, 1, source="drill") for i in range(30)]
    assert ranked_snapshot(mixed)["counted"] == 20 and ranked_snapshot(mixed)["form"] == 0.0
    assert rank_snapshot(mixed)["counted"] == 50  # while the personal rank counts them all
