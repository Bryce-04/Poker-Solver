"""Ranked sets, pure (docs/ranked-6max.md): the pool, the grader and the dealer. No database. The web side of the parity
check is apps/web/src/lib/rankedPool.test.ts; both run apps/web/src/data/ranked-pool.fixtures.json."""

import json
import sys
from collections import Counter
from pathlib import Path

import pytest

from app import ranked
from app.ranked import Spot

WEB_DATA = Path(__file__).parents[3] / "apps/web/src/data"
FIXTURE = json.loads((WEB_DATA / "ranked-pool.fixtures.json").read_text())

sys.path.insert(0, str(Path(__file__).parents[1] / "scripts"))
import make_ranked_pool  # noqa: E402


# --- the chart data is the data the web app ships --------------------------------------------------------


def test_opens_are_the_json_the_web_app_ships():
    shipped = json.loads((WEB_DATA / "open-ranges.json").read_text())
    assert {seat: sorted(hands) for seat, hands in ranked.opens().items()} == shipped


def test_pairs_are_the_json_the_web_app_ships():
    shipped = json.loads((WEB_DATA / "preflop-pairs.json").read_text())
    built = {key: {name: sorted(hands) for name, hands in p.items()} for key, p in ranked.pairs().items()}
    assert built == shipped


# --- parity with the web's engine ------------------------------------------------------------------------


def test_the_fixture_is_what_the_server_pool_says():
    assert FIXTURE["spots"] == [[s.id, ranked.correct(s)] for s in ranked.pool()]
    assert FIXTURE["options"] == {k: list(v) for k, v in ranked.OPTIONS.items()}
    # ...and is the file make_ranked_pool.py would write (so regenerating is never a surprise).
    assert (WEB_DATA / "ranked-pool.fixtures.json").read_text() == make_ranked_pool.render(make_ranked_pool.build())


def test_neighbours_match_the_web_cases():
    assert ranked.neighbours("AA") == ["KK"]
    assert ranked.neighbours("22") == ["33"]
    assert ranked.neighbours("KK") == ["AA", "QQ"]
    assert ranked.neighbours("AKs") == ["AQs", "AKo"]
    assert ranked.neighbours("T9o") == ["J9o", "T8o", "T9s"]


# --- grading ----------------------------------------------------------------------------------------------


def test_a_spot_id_is_the_one_the_web_records():
    assert Spot("vs-open", "BB", "BTN", "KJo").id == "vs-open:BB:BTN:KJo"
    assert Spot("open", "UTG", None, "AA").id == "open:UTG:-:AA"


def test_opening_is_raise_inside_the_range_and_fold_outside():
    assert ranked.correct(Spot("open", "UTG", None, "AA")) == "raise"
    assert ranked.correct(Spot("open", "UTG", None, "72o")) == "fold"


def test_every_kind_can_be_answered_every_way_its_options_allow():
    seen: dict[str, set[str]] = {}
    for s in ranked.pool():
        seen.setdefault(s.kind, set()).add(ranked.correct(s))
    for kind, options in ranked.OPTIONS.items():
        assert seen[kind] <= set(options)  # the right answer is always one of the offered options
    assert seen["open"] == {"fold", "raise"} and seen["vs-open"] == {"fold", "call", "raise"}


def test_grade_says_right_or_wrong_and_what_was_right():
    spot = Spot("open", "UTG", None, "AA")
    assert ranked.grade(spot, "raise") == (True, "raise")
    assert ranked.grade(spot, "fold") == (False, "raise")


def test_an_action_the_spot_does_not_offer_is_an_error_not_a_miss():
    with pytest.raises(ValueError):
        ranked.grade(Spot("open", "UTG", None, "AA"), "call")
    with pytest.raises(ValueError):
        ranked.grade(Spot("vs-4bet", "BB", "BTN", "AA"), "raise")  # you can't raise a 4-bet here
    with pytest.raises(ValueError):
        ranked.grade(Spot("open", "UTG", None, "AA"), "shrug")


# --- the pool ---------------------------------------------------------------------------------------------


def test_the_pool_is_only_close_calls_with_no_repeats_in_a_fixed_order():
    pool = ranked.pool()
    assert len({s.id for s in pool}) == len(pool)
    assert [s.id for s in pool] == sorted(s.id for s in pool)
    assert all(ranked.is_close_call(s) for s in pool)
    assert not ranked.is_close_call(Spot("open", "UTG", None, "72o"))  # every hand around it folds too


def test_every_kind_has_enough_spots_for_its_slots_many_times_over():
    by_kind = Counter(s.kind for s in ranked.pool())
    for kind, slots in ranked.COMPOSITION.items():
        assert by_kind[kind] >= slots * 10


def test_ids_fit_the_decisions_table():
    assert all(len(s.id) <= 64 for s in ranked.pool())


# --- dealing a set ----------------------------------------------------------------------------------------


def test_a_set_has_the_standard_make_up_and_no_repeats():
    spots = ranked.deal_set(1)
    assert len(spots) == ranked.SET_SIZE == sum(ranked.COMPOSITION.values())
    assert dict(Counter(s.kind for s in spots)) == ranked.COMPOSITION
    assert len({s.id for s in spots}) == len(spots)
    assert all(ranked.is_close_call(s) for s in spots)


def test_the_same_seed_deals_the_same_set_and_other_seeds_differ():
    assert ranked.deal_set(5) == ranked.deal_set(5)
    assert len({tuple(s.id for s in ranked.deal_set(seed)) for seed in range(20)}) > 15


def test_a_set_avoids_what_you_have_faced_lately():
    first = ranked.deal_set(3)
    second = ranked.deal_set(3, seen={s.id for s in first})
    assert not ({s.id for s in first} & {s.id for s in second})


def test_when_nearly_everything_is_seen_it_still_deals_a_full_set():
    everything = {s.id for s in ranked.pool()}
    spots = ranked.deal_set(9, seen=everything)  # nothing is unseen: it falls back rather than fail
    assert len(spots) == ranked.SET_SIZE and len({s.id for s in spots}) == ranked.SET_SIZE


def test_the_order_is_shuffled_not_grouped_by_kind():
    kinds = [s.kind for s in ranked.deal_set(2)]
    assert kinds != sorted(kinds, key=list(ranked.COMPOSITION).index)
