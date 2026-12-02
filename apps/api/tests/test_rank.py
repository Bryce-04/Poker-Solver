"""The rating formula (app/rank.py), pure: no database. The shared fixtures are also run by
apps/web/src/lib/rank.test.ts, so the Python and TypeScript formulas cannot drift apart."""

import json
import sys
from pathlib import Path

import pytest

from app import rank
from app.rank import Decision, rating_snapshot, ratings

FIXTURE_PATH = Path(__file__).parents[3] / "apps/web/src/data/rank.fixtures.json"
FIXTURES = json.loads(FIXTURE_PATH.read_text())["cases"]

sys.path.insert(0, str(Path(__file__).parents[1] / "scripts"))
import make_rank_fixtures  # noqa: E402


def _decisions(case):
    return [Decision(d["source"], d["spotId"], d["points"], d["at"], d["id"]) for d in case["decisions"]]


@pytest.mark.parametrize("case", FIXTURES, ids=[f"{c['track']}: {c['name']}" for c in FIXTURES])
def test_shared_fixtures(case):
    snap = rating_snapshot(_decisions(case), case["track"])
    want = case["expected"]
    assert snap["track"] == case["track"]
    assert snap["tier"] == want["tier"]
    assert snap["form"] == want["form"]
    assert snap["counted"] == want["counted"]
    assert snap["placement"]["done"] == want["placementDone"]
    assert (snap["next"] or {}).get("tier") == want["nextTier"]
    assert (snap["next"] or {}).get("form_needed") == want["nextFormNeeded"]
    assert snap["recent_form"] == want["recentForm"]


def test_the_fixture_file_is_what_the_generator_writes():
    assert FIXTURE_PATH.read_text() == make_rank_fixtures.render(make_rank_fixtures.build())


def _d(i, points, source="drill", spot=None, at=None):
    return Decision(source, spot or f"s{i}", points, at if at is not None else 1_000 * i, f"id{i:04d}")


# --- the shape of the ratings -----------------------------------------------------------------------


def test_there_are_two_tracks_each_fed_by_the_source_of_the_same_name():
    assert rank.TRACKS == ("drill", "ranked")
    assert set(rank.SOURCE_WEIGHT) == {"drill", "ranked"}
    assert set(rank.TIERS_BY_TRACK) == set(rank.TRACKS)


def test_each_track_has_its_own_floors_in_order_starting_at_zero():
    for track, tiers in rank.TIERS_BY_TRACK.items():
        floors = [f for _, f in tiers]
        assert floors[0] == 0.0 and floors == sorted(floors), track
        assert [n for n, _ in tiers] == ["bronze", "silver", "gold", "platinum", "diamond"]
    assert rank.TIERS_BY_TRACK["drill"] != rank.TIERS_BY_TRACK["ranked"]  # one scale does not fit both


def test_ratings_returns_both_tracks_and_says_which_is_which():
    both = ratings([_d(i, 1) for i in range(20)] + [_d(100 + i, 0, source="ranked") for i in range(20)])
    assert both["drill"]["track"] == "drill" and both["drill"]["tier"] == "diamond"
    assert both["ranked"]["track"] == "ranked" and both["ranked"]["tier"] == "bronze"


# --- what counts ------------------------------------------------------------------------------------


def test_placement_needs_twenty_counted_decisions():
    assert rating_snapshot([_d(i, 1) for i in range(19)], "drill")["tier"] is None
    assert rating_snapshot([_d(i, 1) for i in range(20)], "drill")["tier"] == "diamond"


def test_a_decision_counts_only_toward_its_own_track():
    mixed = [_d(i, 1, source="drill") for i in range(20)] + [_d(100 + i, 0, source="ranked") for i in range(20)]
    assert rating_snapshot(mixed, "drill")["form"] == 100.0
    assert rating_snapshot(mixed, "ranked")["form"] == 0.0


@pytest.mark.parametrize("source", ["table", "lesson", "anything-else"])
def test_a_source_that_is_not_rated_counts_for_nothing(source):
    many = [_d(i, 1, source=source) for i in range(40)]
    for track in rank.TRACKS:
        assert rating_snapshot(many, track)["counted"] == 0


def test_the_once_a_day_rule_is_per_source():
    same = dict(spot="s", at=1_000)
    # a Drill answer and a ranked answer to one spot both count, each in its own rating
    both = [_d(0, 1, source="drill", **same), _d(1, 1, source="ranked", **same)]
    assert rating_snapshot(both, "drill")["counted"] == 1 and rating_snapshot(both, "ranked")["counted"] == 1
    # ...but two ranked answers to it on one day count once
    twice = [_d(0, 1, source="ranked", **same), _d(1, 1, source="ranked", **same)]
    assert rating_snapshot(twice, "ranked")["counted"] == 1


def test_the_same_spot_the_next_day_counts_again():
    day = rank.DAY_MS
    snap = rating_snapshot([_d(0, 1, spot="x", at=0), _d(1, 1, spot="x", at=5_000), _d(2, 1, spot="x", at=day + 1)], "drill")
    assert snap["counted"] == 2


# --- the numbers ------------------------------------------------------------------------------------


def test_form_rounds_half_up_not_to_even():
    assert rank._round1(0.25) == 0.3
    assert rank._round1(0.35) == 0.4
    assert rank._round1(2.5) == 2.5


def test_the_trend_holds_at_most_twenty_points():
    assert len(rating_snapshot([_d(i, 1) for i in range(60)], "drill")["recent_form"]) == rank.RECENT_POINTS


def test_the_same_form_is_a_different_tier_in_each_track():
    # 54% is past the Drill's silver floor (45) but short of ranked's (55): the reason there are two scales.
    even54 = [int(0.54 * (i + 1)) - int(0.54 * i) for i in range(50)]
    drill = [_d(i, p, source="drill") for i, p in enumerate(even54)]
    ranked_ = [_d(i, p, source="ranked") for i, p in enumerate(even54)]
    assert rating_snapshot(drill, "drill")["tier"] == "silver"
    assert rating_snapshot(ranked_, "ranked")["tier"] == "bronze"


def test_next_tier_is_that_tracks_next_floor():
    d = rating_snapshot([_d(i, 1, source="drill") if i % 4 else _d(i, 0, source="drill") for i in range(20)], "drill")
    r = rating_snapshot([_d(i, 1, source="ranked") if i % 4 else _d(i, 0, source="ranked") for i in range(20)], "ranked")
    assert d["form"] == r["form"] == 75.0
    assert d["tier"] == "platinum" and d["next"] == {"tier": "diamond", "form_needed": 88.0}
    assert r["tier"] == "gold" and r["next"] == {"tier": "platinum", "form_needed": 80.0}
