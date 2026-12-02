"""The ratings (docs/rank-mvp.md): POST /rank/decisions records graded decisions, GET /rank says where you stand.

There are two ratings, one per track (app/rank.py): `drill` (decisions against the solver) and `ranked` (the server-graded
ranked sets). The server stores what the web app tells it and computes both itself, from the stored decisions, with the same
formula as apps/web/src/lib/rank.ts (held together by shared fixtures). Each user only ever sees and changes their own rows.

The practice table's preflop hands ("table") count toward neither rating: Practice is for learning. An app that still sends
them is accepted and they are ignored, so an older client's upload never fails.

An upload is idempotent: the client makes each decision's id, and an id already stored (for that user) is left alone, so a
retry after a dropped connection can never double count. The ratings need only recent history, so each account keeps its
latest MAX_DECISIONS_PER_USER rows and older ones are pruned.

The response keeps the Drill rating's fields at the top level, as the old single rank had them, so a web app deployed before
the two ratings still reads it; the new app reads `tracks`.
"""

import time
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, StringConstraints, model_validator
from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from .. import rank
from ..auth import current_user_id
from ..db import DecisionRow, get_db

router = APIRouter(prefix="/rank", tags=["rank"])

MAX_BATCH = 50
# Far more than the rank reads (it needs the last WINDOW counted decisions); stops one account filling the table.
MAX_DECISIONS_PER_USER = 2000
# A clock this far ahead of the server is wrong; accepting it would pin the newest decision.
MAX_CLOCK_SKEW_MS = 24 * 3600 * 1000

# The Drill's verdicts and the points each is worth (apps/web/src/lib/drill.ts). The practice table has
# no middle grade: a decision there is right (best) or wrong (miss).
POINTS = {"best": 1.0, "good": 0.5, "miss": 0.0}
SpotId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_.:|/-]{1,64}$")]


class DecisionIn(BaseModel):
    id: UUID
    source: Literal["drill", "table"]
    spot_id: SpotId
    verdict: Literal["best", "good", "miss"]
    points: float
    at: int = Field(ge=0, description="When it was decided, client ms since the epoch.")

    @model_validator(mode="after")
    def _points_match_the_verdict(self) -> "DecisionIn":
        if self.points != POINTS[self.verdict]:
            raise ValueError(f"a {self.verdict} decision is worth {POINTS[self.verdict]} points")
        if self.source == "table" and self.verdict == "good":
            raise ValueError("the practice table has no 'good' grade")
        return self


class DecisionBatch(BaseModel):
    decisions: list[DecisionIn] = Field(min_length=1, max_length=MAX_BATCH)


class Placement(BaseModel):
    done: int
    needed: int


class NextTier(BaseModel):
    tier: str
    form_needed: float


class RankSnapshot(BaseModel):
    track: str
    tier: str | None
    form: float | None
    counted: int
    placement: Placement
    next: NextTier | None
    recent_form: list[float]


def snapshot_for(db: Session, user: UUID, track: str) -> RankSnapshot:
    """One of the user's ratings ("drill" or "ranked"), from the stored decisions of the source with that name."""
    rows = db.execute(
        select(DecisionRow.id, DecisionRow.source, DecisionRow.spot_id, DecisionRow.points, DecisionRow.decided_at)
        .where(DecisionRow.user_id == user, DecisionRow.source == track)
        .order_by(DecisionRow.decided_at, DecisionRow.id)
    ).all()
    decisions = [rank.Decision(r.source, r.spot_id, r.points, r.decided_at, str(r.id)) for r in rows]
    return RankSnapshot(**rank.rating_snapshot(decisions, track))


def prune_decisions(db: Session, user: UUID) -> None:
    """Keeps an account's latest MAX_DECISIONS_PER_USER decisions (the rank needs only recent history). Used by both the
    app's uploads and the decisions the server writes when it grades a ranked set."""
    total = db.scalar(select(func.count()).select_from(DecisionRow).where(DecisionRow.user_id == user)) or 0
    if total > MAX_DECISIONS_PER_USER:
        oldest = db.execute(
            select(DecisionRow.id)
            .where(DecisionRow.user_id == user)
            .order_by(DecisionRow.decided_at, DecisionRow.id)
            .limit(total - MAX_DECISIONS_PER_USER)
        ).scalars().all()
        db.execute(delete(DecisionRow).where(DecisionRow.user_id == user, DecisionRow.id.in_(oldest)))


class RatingsOut(RankSnapshot):
    """The Drill rating's fields at the top level (for a web app from before there were two ratings), plus both."""

    tracks: dict[str, RankSnapshot]


def ratings_for(db: Session, user: UUID) -> RatingsOut:
    both = {track: snapshot_for(db, user, track) for track in rank.TRACKS}
    return RatingsOut(**both["drill"].model_dump(), tracks=both)


@router.get("")
def get_rank(user: UUID = Depends(current_user_id), db: Session = Depends(get_db)) -> RatingsOut:
    return ratings_for(db, user)


@router.post("/decisions")
def record_decisions(
    body: DecisionBatch,
    user: UUID = Depends(current_user_id),
    db: Session = Depends(get_db),
) -> RatingsOut:
    """Stores the rated decisions it hasn't seen (by id) and returns both ratings afterwards."""
    if any(d.at > time.time() * 1000 + MAX_CLOCK_SKEW_MS for d in body.decisions):
        raise HTTPException(status_code=422, detail="A decision time is in the future.")

    first: dict[UUID, DecisionIn] = {}  # the same id twice in one batch: the first one wins
    for d in body.decisions:
        if d.source in rank.SOURCE_WEIGHT:  # "table" (an older app's practice hands) is accepted and ignored
            first.setdefault(d.id, d)
    rows = [
        {
            "user_id": user,
            "id": d.id,
            "source": d.source,
            "spot_id": d.spot_id,
            "verdict": d.verdict,
            "points": d.points,
            "decided_at": d.at,
        }
        for d in first.values()
    ]
    if rows:
        # ON CONFLICT DO NOTHING: a retry, or two uploads racing, cannot double count or fail.
        db.execute(insert(DecisionRow).values(rows).on_conflict_do_nothing(index_elements=["user_id", "id"]))

    prune_decisions(db, user)
    db.commit()
    return ratings_for(db, user)
