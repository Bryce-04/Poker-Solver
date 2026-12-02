"""POST /rank/decisions and GET /rank: per-user storage of graded decisions, and the rank computed from them."""

import time
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app import rank
from app.db import engine
from app.main import app
from app.routes import rank as rank_route
from conftest import make_token

client = TestClient(app)

NOW = int(time.time() * 1000)
DAY = rank.DAY_MS


@pytest.fixture(autouse=True)
def clean_decisions_table():
    with engine.begin() as conn:
        conn.execute(text("TRUNCATE decisions"))
    yield


def decision(i=0, verdict="best", source="drill", spot=None, at=None, id=None):
    return {
        "id": id or str(uuid4()),
        "source": source,
        "spot_id": spot or f"spot-{i}",
        "verdict": verdict,
        "points": {"best": 1.0, "good": 0.5, "miss": 0.0}[verdict],
        "at": at if at is not None else NOW - 100_000 + i,
    }


def post(decisions, headers):
    return client.post("/rank/decisions", json={"decisions": decisions}, headers=headers)


def test_both_endpoints_need_sign_in():
    assert client.get("/rank").status_code == 401
    assert client.post("/rank/decisions", json={"decisions": [decision()]}).status_code == 401


def test_a_new_account_is_unranked_and_placing(auth_headers):
    snap = client.get("/rank", headers=auth_headers).json()
    assert snap == {
        "tier": None,
        "form": None,
        "counted": 0,
        "placement": {"done": 0, "needed": rank.PLACEMENT},
        "next": None,
        "recent_form": [],
    }


def test_recording_decisions_returns_the_new_rank_and_it_persists(auth_headers):
    res = post([decision(i) for i in range(rank.PLACEMENT)], auth_headers)
    assert res.status_code == 200
    snap = res.json()
    assert snap["tier"] == "diamond" and snap["form"] == 100.0 and snap["counted"] == rank.PLACEMENT
    assert client.get("/rank", headers=auth_headers).json() == snap


def test_the_stored_rank_matches_the_formula(auth_headers):
    # A mixed history, uploaded in two batches: the route must give exactly what rank.py gives.
    items = [decision(i, verdict=("best", "good", "miss", "best")[i % 4]) for i in range(40)]
    post(items[:25], auth_headers)
    got = post(items[25:], auth_headers).json()
    want = rank.rank_snapshot([rank.Decision(d["source"], d["spot_id"], d["points"], d["at"], d["id"]) for d in items])
    assert got == want


def test_uploading_the_same_decisions_again_changes_nothing(auth_headers):
    batch = [decision(i) for i in range(rank.PLACEMENT)]
    first = post(batch, auth_headers).json()
    again = post(batch, auth_headers).json()
    assert again == first and again["counted"] == rank.PLACEMENT


def test_a_repeated_id_inside_one_batch_counts_once(auth_headers):
    one = decision(0)
    assert post([one, one], auth_headers).json()["counted"] == 1


def test_the_same_spot_twice_in_a_day_counts_once_but_both_are_kept(auth_headers):
    a, b = decision(0, spot="x", at=NOW - 5000), decision(1, spot="x", at=NOW - 4000)
    snap = post([a, b], auth_headers).json()
    assert snap["counted"] == 1
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM decisions")).scalar() == 2


def test_one_account_never_sees_or_disturbs_anothers_decisions(auth_headers):
    other = {"Authorization": f"Bearer {make_token(uuid4())}"}
    shared_id = str(uuid4())  # the same client id in two accounts must not collide
    post([decision(0, id=shared_id)] + [decision(i) for i in range(1, rank.PLACEMENT)], auth_headers)
    post([decision(0, verdict="miss", id=shared_id)], other)
    mine = client.get("/rank", headers=auth_headers).json()
    theirs = client.get("/rank", headers=other).json()
    assert mine["counted"] == rank.PLACEMENT and mine["tier"] == "diamond"
    assert theirs["counted"] == 1 and theirs["tier"] is None


@pytest.mark.parametrize(
    "bad",
    [
        {"verdict": "best", "points": 0.5},  # points must match the verdict
        {"verdict": "miss", "points": 1.0},
        {"verdict": "great"},
        {"source": "lesson"},
        {"source": "ranked"},  # only the server writes these, when it grades a ranked set
        {"source": "table", "verdict": "good", "points": 0.5},  # the table has no middle grade
        {"spot_id": ""},
        {"spot_id": "has spaces"},
        {"spot_id": "x" * 65},
        {"id": "not-a-uuid"},
        {"at": -1},
    ],
)
def test_a_malformed_decision_is_a_422_and_stores_nothing(auth_headers, bad):
    res = post([{**decision(0), **bad}], auth_headers)
    assert res.status_code == 422
    assert client.get("/rank", headers=auth_headers).json()["counted"] == 0


def test_a_decision_from_the_future_is_refused(auth_headers):
    res = post([decision(0, at=NOW + 2 * DAY)], auth_headers)
    assert res.status_code == 422
    assert client.get("/rank", headers=auth_headers).json()["counted"] == 0


def test_a_batch_must_be_between_one_and_fifty(auth_headers):
    assert post([], auth_headers).status_code == 422
    assert post([decision(i) for i in range(rank_route.MAX_BATCH + 1)], auth_headers).status_code == 422
    assert post([decision(i) for i in range(rank_route.MAX_BATCH)], auth_headers).status_code == 200


def test_an_account_keeps_only_its_latest_decisions(auth_headers, monkeypatch):
    monkeypatch.setattr(rank_route, "MAX_DECISIONS_PER_USER", 30)
    post([decision(i, spot=f"a{i}", at=NOW - 100_000 + i) for i in range(30)], auth_headers)
    post([decision(i, spot=f"b{i}", at=NOW - 50_000 + i) for i in range(10)], auth_headers)
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM decisions")).scalar() == 30
        # The newest ten are the second batch; the ten oldest of the first batch were dropped.
        assert conn.execute(text("SELECT count(*) FROM decisions WHERE spot_id LIKE 'b%'")).scalar() == 10
        assert conn.execute(text("SELECT count(*) FROM decisions WHERE spot_id IN ('a0','a9')")).scalar() == 0
        assert conn.execute(text("SELECT count(*) FROM decisions WHERE spot_id = 'a10'")).scalar() == 1
