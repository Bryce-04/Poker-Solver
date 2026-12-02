"""Ranked sets (docs/ranked-6max.md): the server deals a set, the app plays it, the server grades it.

POST /ranked/sets deals 15 close-call spots (app/ranked.py) and keeps them; the answers never leave the server. The
app sends back only its answers (POST /ranked/sets/{id}/submit), the server grades them against what it dealt, and
writes the resulting `decisions` rows itself, as source "ranked". POST /rank/decisions refuses that source, so a
ranked decision cannot be forged from the app. Each user only ever sees and changes their own sets.

What this stops: forged scores, replaying a set (it can be submitted once) and re-rolling for easy hands (one active
set at a time and a daily cap). What it does not stop: a player looking an answer up in the charts the app also ships
for Practice. The clock is the app's courtesy; the server only checks the total time is plausible.
"""

import secrets
import time
from uuid import UUID, uuid4, uuid5

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from .. import ranked
from ..auth import current_user_id
from ..db import DecisionRow, RankedSetRow, get_db
from .rank import RankSnapshot, prune_decisions, snapshot_for

router = APIRouter(prefix="/ranked", tags=["ranked"])

# The clock (the app enforces it; see the module docstring): per decision, plus a bank to spend across the set.
PER_SPOT_MS = 15_000
BANK_MS = 30_000
# A set can't be started and abandoned until the hands look good: one active set at a time, and a daily cap.
SET_TTL_MS = 30 * 60 * 1000
MAX_SETS_PER_DAY = 10
DAY_MS = 24 * 3600 * 1000
# How many of a player's latest sets are remembered, so a new set avoids spots they just faced.
SEEN_SETS = 5
# Nobody reads a hand and taps an answer in less than this, so a submit faster than this per answered spot is a script.
MIN_MS_PER_ANSWER = 500
# A set's decisions get ids made from the set's id, so submitting is idempotent however it is retried.
_DECISION_NAMESPACE = UUID("6ab1c1d2-3f3e-4c7a-9b1d-5e2f8a4d7c10")
KEEP_SETS_PER_USER = 200


class SpotOut(BaseModel):
    kind: str
    hero: str
    opponent: str | None
    hand: str


class Clock(BaseModel):
    per_spot_ms: int
    bank_ms: int


class SetOut(BaseModel):
    id: UUID
    spots: list[SpotOut]
    clock: Clock
    dealt_at: int
    expires_at: int


class AnswerIn(BaseModel):
    spot: int = Field(ge=0, le=ranked.SET_SIZE - 1, description="The spot's position in the set.")
    # None is a timeout: the clock ran out before an answer.
    action: str | None
    ms: int = Field(ge=0, le=10 * 60 * 1000, description="How long the app says the player took.")


class SubmitIn(BaseModel):
    answers: list[AnswerIn] = Field(max_length=ranked.SET_SIZE)


class ResultOut(BaseModel):
    spot: int
    action: str | None
    correct: bool
    best: str


class SubmitOut(BaseModel):
    results: list[ResultOut]
    correct: int
    total: int
    rank_before: RankSnapshot
    rank_after: RankSnapshot
    ranked_before: RankSnapshot
    ranked_after: RankSnapshot


class SetSummary(BaseModel):
    id: UUID
    dealt_at: int
    status: str
    correct: int | None
    total: int


class RatingOut(BaseModel):
    ranked: RankSnapshot
    sets_today: int
    max_sets_per_day: int


def _now_ms() -> int:
    return int(time.time() * 1000)


def _spots(row: RankedSetRow) -> list[ranked.Spot]:
    return [ranked.Spot(s["kind"], s["hero"], s["opponent"], s["hand"]) for s in row.spots]


def _status(row: RankedSetRow, now: int) -> str:
    return "submitted" if row.submitted_at is not None else "expired" if now >= row.expires_at else "active"


def _out(row: RankedSetRow) -> SetOut:
    return SetOut(
        id=row.id,
        spots=[SpotOut(**s.as_dict()) for s in _spots(row)],
        clock=Clock(per_spot_ms=PER_SPOT_MS, bank_ms=BANK_MS),
        dealt_at=row.dealt_at,
        expires_at=row.expires_at,
    )


def _own_set(db: Session, user: UUID, set_id: UUID) -> RankedSetRow:
    row = db.get(RankedSetRow, set_id)
    if row is None or row.user_id != user:  # someone else's set is the same 404 as a missing one
        raise HTTPException(status_code=404, detail="No such set.")
    return row


@router.post("/sets")
def deal_set(user: UUID = Depends(current_user_id), db: Session = Depends(get_db)) -> SetOut:
    """Deals a new set. 409 (with the active set's id, so the app can resume it) if one is still open; 429 at the cap."""
    now = _now_ms()
    latest = db.scalars(
        select(RankedSetRow).where(RankedSetRow.user_id == user).order_by(RankedSetRow.dealt_at.desc()).limit(SEEN_SETS)
    ).all()
    for row in latest:
        if _status(row, now) == "active":
            raise HTTPException(
                status_code=409, detail={"message": "You have a set in progress.", "active_set_id": str(row.id)}
            )
    dealt_today = db.scalar(
        select(func.count()).select_from(RankedSetRow).where(RankedSetRow.user_id == user, RankedSetRow.dealt_at > now - DAY_MS)
    )
    if (dealt_today or 0) >= MAX_SETS_PER_DAY:
        raise HTTPException(status_code=429, detail="That's the limit of ranked sets for today. Come back tomorrow.")

    seen = {spot.id for row in latest for spot in _spots(row)}
    seed = secrets.randbits(62)
    row = RankedSetRow(
        id=uuid4(),
        user_id=user,
        seed=seed,
        spots=[s.as_dict() for s in ranked.deal_set(seed, seen)],
        dealt_at=now,
        expires_at=now + SET_TTL_MS,
    )
    db.add(row)
    # Old sets are only history; keep the latest few hundred.
    old = db.scalars(
        select(RankedSetRow.id)
        .where(RankedSetRow.user_id == user)
        .order_by(RankedSetRow.dealt_at.desc())
        .offset(KEEP_SETS_PER_USER)
    ).all()
    if old:
        db.execute(delete(RankedSetRow).where(RankedSetRow.id.in_(old)))
    db.commit()
    return _out(row)


@router.get("/sets/{set_id}")
def get_set(set_id: UUID, user: UUID = Depends(current_user_id), db: Session = Depends(get_db)) -> SetOut:
    """An active set, to resume it. A set that was submitted or has expired is 410: there is nothing left to play."""
    row = _own_set(db, user, set_id)
    if _status(row, _now_ms()) != "active":
        raise HTTPException(status_code=410, detail="That set is over.")
    return _out(row)


@router.get("/sets")
def list_sets(user: UUID = Depends(current_user_id), db: Session = Depends(get_db)) -> list[SetSummary]:
    """The latest sets, newest first, for a history list."""
    now = _now_ms()
    rows = db.scalars(select(RankedSetRow).where(RankedSetRow.user_id == user).order_by(RankedSetRow.dealt_at.desc()).limit(20)).all()
    return [
        SetSummary(id=r.id, dealt_at=r.dealt_at, status=_status(r, now), correct=r.correct, total=len(r.spots)) for r in rows
    ]


@router.get("/rating")
def get_rating(user: UUID = Depends(current_user_id), db: Session = Depends(get_db)) -> RatingOut:
    """The Ranked rating (decisions graded by the server only), and how many sets were dealt in the last day."""
    dealt_today = db.scalar(
        select(func.count()).select_from(RankedSetRow).where(RankedSetRow.user_id == user, RankedSetRow.dealt_at > _now_ms() - DAY_MS)
    )
    return RatingOut(ranked=snapshot_for(db, user, ranked_only=True), sets_today=dealt_today or 0, max_sets_per_day=MAX_SETS_PER_DAY)


@router.post("/sets/{set_id}/submit")
def submit_set(
    set_id: UUID,
    body: SubmitIn,
    user: UUID = Depends(current_user_id),
    db: Session = Depends(get_db),
) -> SubmitOut:
    """Grades the answers against the spots the server dealt, records them as ranked decisions, and returns the result
    with the rank before and after. A set can be submitted once; an expired set cannot be submitted."""
    row = _own_set(db, user, set_id)
    now = _now_ms()
    status = _status(row, now)
    if status == "submitted":
        raise HTTPException(status_code=409, detail="That set was already submitted.")
    if status == "expired":
        raise HTTPException(status_code=410, detail="That set expired before it was submitted.")

    spots = _spots(row)
    by_spot: dict[int, AnswerIn] = {}
    for a in body.answers:
        if a.spot >= len(spots):
            raise HTTPException(status_code=422, detail=f"There is no spot {a.spot} in this set.")
        if a.spot in by_spot:
            raise HTTPException(status_code=422, detail=f"Spot {a.spot} was answered twice.")
        if a.action is not None and a.action not in ranked.OPTIONS[spots[a.spot].kind]:
            raise HTTPException(status_code=422, detail=f"{a.action!r} is not an option at spot {a.spot}.")
        by_spot[a.spot] = a

    # The clock is the app's; the server only rejects what a person can't have done.
    answered = sum(1 for a in by_spot.values() if a.action is not None)
    elapsed = now - row.dealt_at
    if elapsed < MIN_MS_PER_ANSWER * answered:
        raise HTTPException(status_code=422, detail="That set was answered too fast to be played.")
    if sum(a.ms for a in by_spot.values()) > elapsed + 5_000:
        raise HTTPException(status_code=422, detail="Those times add up to more than the set took.")

    results: list[ResultOut] = []
    for i, spot in enumerate(spots):
        a = by_spot.get(i)
        action = a.action if a else None
        best = ranked.correct(spot)
        results.append(ResultOut(spot=i, action=action, correct=action is not None and action == best, best=best))
    n_correct = sum(1 for r in results if r.correct)

    rank_before = snapshot_for(db, user)
    ranked_before = snapshot_for(db, user, ranked_only=True)

    # Claim the set first: of two racing submits, only one flips submitted_at from null, and the other is refused.
    claimed = db.execute(
        update(RankedSetRow)
        .where(RankedSetRow.id == row.id, RankedSetRow.user_id == user, RankedSetRow.submitted_at.is_(None))
        .values(submitted_at=now, correct=n_correct)
    )
    if claimed.rowcount != 1:
        db.rollback()
        raise HTTPException(status_code=409, detail="That set was already submitted.")
    rows = [
        {
            "user_id": user,
            "id": uuid5(_DECISION_NAMESPACE, f"{row.id}:{i}"),
            "source": "ranked",
            "spot_id": spots[i].id,
            "verdict": "best" if r.correct else "miss",
            "points": 1.0 if r.correct else 0.0,
            # One per spot, spaced a millisecond apart so they keep the set's order.
            "decided_at": now - (len(spots) - 1 - i),
        }
        for i, r in enumerate(results)
    ]
    db.execute(insert(DecisionRow).values(rows).on_conflict_do_nothing(index_elements=["user_id", "id"]))
    prune_decisions(db, user)
    db.commit()

    return SubmitOut(
        results=results,
        correct=n_correct,
        total=len(spots),
        rank_before=rank_before,
        rank_after=snapshot_for(db, user),
        ranked_before=ranked_before,
        ranked_after=snapshot_for(db, user, ranked_only=True),
    )
