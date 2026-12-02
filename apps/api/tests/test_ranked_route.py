"""Ranked sets over HTTP (docs/ranked-6max.md): dealing, resuming, grading, and what a client can't do."""

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app import ranked
from app.db import engine
from app.main import app
from app.routes import ranked as ranked_route
from conftest import make_token

client = TestClient(app)


@pytest.fixture(autouse=True)
def clean_tables(monkeypatch):
    with engine.begin() as conn:
        conn.execute(text("TRUNCATE ranked_sets, decisions"))
    # Most tests submit the moment they deal; the "too fast" rule has its own test with the real value.
    monkeypatch.setattr(ranked_route, "MIN_MS_PER_ANSWER", 0)
    yield


def deal(headers):
    return client.post("/ranked/sets", headers=headers)


def spots_of(body):
    return [ranked.Spot(s["kind"], s["hero"], s["opponent"], s["hand"]) for s in body["spots"]]


def answers(body, *, right=True, skip=()):
    """Answers for a dealt set: the right action at each spot (or a wrong one), leaving `skip` unanswered (timeouts)."""
    out = []
    for i, spot in enumerate(spots_of(body)):
        best = ranked.correct(spot)
        if right:
            action = best
        else:
            action = next(o for o in ranked.OPTIONS[spot.kind] if o != best)
        out.append({"spot": i, "action": None if i in skip else action, "ms": 100})
    return out


def submit(set_id, payload, headers):
    return client.post(f"/ranked/sets/{set_id}/submit", json={"answers": payload}, headers=headers)


def backdate(set_id, ms):
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE ranked_sets SET dealt_at = dealt_at - :ms, expires_at = expires_at - :ms WHERE id = :id"),
            {"ms": ms, "id": set_id},
        )


def decision_rows(user_id):
    with engine.connect() as conn:
        return conn.execute(
            text("SELECT source, spot_id, verdict, points FROM decisions WHERE user_id = :u ORDER BY decided_at"),
            {"u": user_id},
        ).all()


def other_headers():
    return {"Authorization": f"Bearer {make_token(uuid4())}"}


# --- who can do what ---------------------------------------------------------------------------------


def test_every_endpoint_needs_sign_in():
    assert client.post("/ranked/sets").status_code == 401
    assert client.get("/ranked/sets").status_code == 401
    assert client.get("/ranked/rating").status_code == 401
    assert client.get(f"/ranked/sets/{uuid4()}").status_code == 401
    assert client.post(f"/ranked/sets/{uuid4()}/submit", json={"answers": []}).status_code == 401


def test_you_cannot_see_or_submit_someone_elses_set(auth_headers):
    body = deal(auth_headers).json()
    stranger = other_headers()
    assert client.get(f"/ranked/sets/{body['id']}", headers=stranger).status_code == 404
    assert submit(body["id"], answers(body), stranger).status_code == 404
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM decisions")).scalar() == 0


# --- dealing -----------------------------------------------------------------------------------------


def test_a_dealt_set_has_the_standard_make_up_and_no_answers(auth_headers):
    res = deal(auth_headers)
    assert res.status_code == 200
    body = res.json()
    assert len(body["spots"]) == ranked.SET_SIZE
    assert all(set(s) == {"kind", "hero", "opponent", "hand"} for s in body["spots"])  # nothing about the right answer
    assert "best" not in res.text and "correct" not in res.text
    assert body["clock"] == {"per_spot_ms": ranked_route.PER_SPOT_MS, "bank_ms": ranked_route.BANK_MS}
    assert body["expires_at"] - body["dealt_at"] == ranked_route.SET_TTL_MS
    assert all(ranked.is_close_call(s) for s in spots_of(body))


def test_a_second_deal_while_one_is_open_points_at_the_open_one(auth_headers):
    first = deal(auth_headers).json()
    res = deal(auth_headers)
    assert res.status_code == 409
    assert res.json()["detail"]["active_set_id"] == first["id"]


def test_an_open_set_can_be_resumed(auth_headers):
    first = deal(auth_headers).json()
    again = client.get(f"/ranked/sets/{first['id']}", headers=auth_headers)
    assert again.status_code == 200 and again.json() == first


def test_an_expired_set_is_over_and_a_new_one_can_be_dealt(auth_headers):
    first = deal(auth_headers).json()
    backdate(first["id"], ranked_route.SET_TTL_MS + 1000)
    assert client.get(f"/ranked/sets/{first['id']}", headers=auth_headers).status_code == 410
    assert deal(auth_headers).status_code == 200


def test_the_daily_cap_stops_dealing_and_abandoned_sets_count(auth_headers, monkeypatch):
    monkeypatch.setattr(ranked_route, "MAX_SETS_PER_DAY", 2)
    for _ in range(2):
        body = deal(auth_headers).json()
        backdate(body["id"], ranked_route.SET_TTL_MS + 1000)  # abandoned, never submitted
    assert deal(auth_headers).status_code == 429


def test_a_new_set_avoids_the_spots_of_the_last_one(auth_headers):
    first = deal(auth_headers).json()
    submit(first["id"], answers(first), auth_headers)
    second = deal(auth_headers).json()
    assert not ({s.id for s in spots_of(first)} & {s.id for s in spots_of(second)})


# --- submitting --------------------------------------------------------------------------------------


def test_a_perfect_set_scores_full_marks_and_is_recorded_by_the_server(auth_headers, user_id):
    body = deal(auth_headers).json()
    res = submit(body["id"], answers(body), auth_headers)
    assert res.status_code == 200
    out = res.json()
    assert out["correct"] == out["total"] == ranked.SET_SIZE
    assert all(r["correct"] for r in out["results"])
    rows = decision_rows(user_id)
    assert len(rows) == ranked.SET_SIZE
    assert {r.source for r in rows} == {"ranked"} and {r.verdict for r in rows} == {"best"} and {r.points for r in rows} == {1.0}
    assert {r.spot_id for r in rows} == {s.id for s in spots_of(body)}


def test_wrong_answers_and_timeouts_are_misses_and_say_what_was_right(auth_headers, user_id):
    body = deal(auth_headers).json()
    out = submit(body["id"], answers(body, right=False, skip={0, 1}), auth_headers).json()
    assert out["correct"] == 0
    for r, spot in zip(out["results"], spots_of(body)):
        assert r["best"] == ranked.correct(spot) and r["correct"] is False
    assert [r["action"] for r in out["results"][:2]] == [None, None]  # timeouts
    assert {r.verdict for r in decision_rows(user_id)} == {"miss"}


def test_a_set_you_never_finished_still_grades_what_you_answered(auth_headers):
    body = deal(auth_headers).json()
    partial = answers(body)[:5]  # the other ten were never answered
    out = submit(body["id"], partial, auth_headers).json()
    assert out["correct"] == 5 and out["total"] == ranked.SET_SIZE


def test_the_result_carries_the_ranked_rating_before_and_after(auth_headers):
    body = deal(auth_headers).json()
    out = submit(body["id"], answers(body), auth_headers).json()
    assert out["ranked_before"]["counted"] == 0 and out["ranked_after"]["counted"] == ranked.SET_SIZE
    assert out["ranked_after"]["track"] == "ranked"
    assert out["ranked_after"]["tier"] is None  # 15 of the 20 it takes to place
    assert "rank_before" not in out and "rank_after" not in out  # there is no blended rank any more


def test_ranked_sets_feed_the_ranked_rating_and_only_that(auth_headers, user_id):
    for _ in range(2):  # two sets: 30 decisions, so the ranked rating is placed
        body = deal(auth_headers).json()
        out = submit(body["id"], answers(body), auth_headers).json()
    assert out["ranked_after"]["tier"] == "diamond" and out["ranked_after"]["form"] == 100.0
    ratings = client.get("/rank", headers=auth_headers).json()["tracks"]
    assert ratings["ranked"] == out["ranked_after"]
    assert ratings["drill"]["counted"] == 0  # a perfect ranked record does not touch the Drill rating
    assert client.get("/ranked/rating", headers=auth_headers).json()["ranked"] == out["ranked_after"]


def test_the_ranked_rating_ignores_decisions_the_app_graded(auth_headers):
    posted = [
        {"id": str(uuid4()), "source": "drill", "spot_id": f"drill-{i}", "verdict": "best", "points": 1.0, "at": 1_700_000_000_000 + i}
        for i in range(20)
    ]
    assert client.post("/rank/decisions", json={"decisions": posted}, headers=auth_headers).status_code == 200
    rating = client.get("/ranked/rating", headers=auth_headers).json()
    assert rating["ranked"]["counted"] == 0  # a perfect Drill record does not touch the public rating
    assert client.get("/rank", headers=auth_headers).json()["tracks"]["drill"]["counted"] == 20


def test_a_set_can_be_submitted_once(auth_headers, user_id):
    body = deal(auth_headers).json()
    assert submit(body["id"], answers(body), auth_headers).status_code == 200
    assert submit(body["id"], answers(body), auth_headers).status_code == 409
    assert len(decision_rows(user_id)) == ranked.SET_SIZE  # nothing was counted twice


def test_an_expired_set_cannot_be_submitted(auth_headers, user_id):
    body = deal(auth_headers).json()
    backdate(body["id"], ranked_route.SET_TTL_MS + 1000)
    assert submit(body["id"], answers(body), auth_headers).status_code == 410
    assert decision_rows(user_id) == []


def test_a_client_cannot_forge_a_ranked_decision(auth_headers):
    forged = [{"id": str(uuid4()), "source": "ranked", "spot_id": "open:UTG:-:AA", "verdict": "best", "points": 1.0, "at": 1_700_000_000_000}]
    assert client.post("/rank/decisions", json={"decisions": forged}, headers=auth_headers).status_code == 422


@pytest.mark.parametrize(
    "bad",
    [
        {"spot": 15, "action": "fold", "ms": 100},  # no such spot
        {"spot": -1, "action": "fold", "ms": 100},
        {"spot": 0, "action": "shrug", "ms": 100},  # not an action at all
        {"spot": 0, "action": "fold", "ms": -5},
        {"spot": 0, "action": "fold", "ms": 99_999_999},
    ],
)
def test_malformed_answers_are_refused_and_record_nothing(auth_headers, user_id, bad):
    body = deal(auth_headers).json()
    assert submit(body["id"], [bad], auth_headers).status_code == 422
    assert decision_rows(user_id) == []
    # ...and the set is still there to be played properly.
    assert submit(body["id"], answers(body), auth_headers).status_code == 200


def test_an_action_the_spot_does_not_offer_is_refused(auth_headers):
    body = deal(auth_headers).json()
    spots = spots_of(body)
    i = next(i for i, s in enumerate(spots) if s.kind == "vs-4bet")  # you can only fold or call a 4-bet
    assert submit(body["id"], [{"spot": i, "action": "raise", "ms": 100}], auth_headers).status_code == 422


def test_the_same_spot_answered_twice_is_refused(auth_headers):
    body = deal(auth_headers).json()
    twice = [{"spot": 0, "action": "fold", "ms": 100}, {"spot": 0, "action": "fold", "ms": 100}]
    assert submit(body["id"], twice, auth_headers).status_code == 422


def test_a_set_answered_faster_than_a_person_can_is_refused(auth_headers, monkeypatch, user_id):
    monkeypatch.setattr(ranked_route, "MIN_MS_PER_ANSWER", 500)  # the real rule
    body = deal(auth_headers).json()
    res = submit(body["id"], answers(body), auth_headers)  # all 15, instantly
    assert res.status_code == 422 and "too fast" in res.json()["detail"]
    assert decision_rows(user_id) == []
    backdate(body["id"], 60_000)  # a minute later the same answers are plausible
    assert submit(body["id"], answers(body), auth_headers).status_code == 200


def test_times_that_add_up_to_more_than_the_set_took_are_refused(auth_headers):
    body = deal(auth_headers).json()
    liar = [{**a, "ms": 500_000} for a in answers(body)[:3]]
    assert submit(body["id"], liar, auth_headers).status_code == 422


# --- history -----------------------------------------------------------------------------------------


def test_history_lists_your_sets_newest_first_with_their_scores(auth_headers):
    first = deal(auth_headers).json()
    submit(first["id"], answers(first), auth_headers)
    second = deal(auth_headers).json()
    rows = client.get("/ranked/sets", headers=auth_headers).json()
    assert [r["id"] for r in rows] == [second["id"], first["id"]]
    assert [r["status"] for r in rows] == ["active", "submitted"]
    assert rows[1]["correct"] == ranked.SET_SIZE and rows[1]["total"] == ranked.SET_SIZE and rows[0]["correct"] is None


def test_history_is_only_yours(auth_headers):
    deal(auth_headers)
    assert client.get("/ranked/sets", headers=other_headers()).json() == []


def test_the_rating_endpoint_counts_todays_sets(auth_headers):
    deal(auth_headers)
    out = client.get("/ranked/rating", headers=auth_headers).json()
    assert out["sets_today"] == 1 and out["max_sets_per_day"] == ranked_route.MAX_SETS_PER_DAY
    assert out["ranked"]["counted"] == 0
