"""The ratings: how good your decisions have been, rated against the solver or the charts (docs/rank-mvp.md,
docs/ranked-6max.md).

There are two separate ratings, because they measure different things on different scales:
  - **drill**: flop, turn and river decisions against the solver (the Drill, and the practice table's postflop steps).
  - **ranked**: preflop decisions in ranked sets, dealt and graded by the server against the reference charts.
The practice table's preflop hands count toward neither: Practice is for learning, Ranked is the test.

Pure functions, no database and no clock. The same formula is in apps/web/src/lib/rank.ts and both run
apps/web/src/data/rank.fixtures.json, so they cannot drift apart. Change the two together.

A decision scores 1 (best), 0.5 (good) or 0 (miss). Each counts with a weight (1 for the sources above, 0 for anything
else), and zero for a spot already seen from the same source earlier the same UTC day (no grinding one spot). Form is the
weighted average over the last WINDOW counted decisions, as a percentage. You are unranked until PLACEMENT decisions have
counted. The tier follows the form, with a buffer on the way down so it does not flicker around a threshold. Each track has
its own tier floors, set from apps/api/scripts/rank_calibration.py: the same skill scores differently on a Drill spot (the
solver mixes, so even perfect play of its mix scores about 82) and a ranked spot (one right answer), so one scale would
mean different things on each.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Iterable, Literal

Track = Literal["drill", "ranked"]
TRACKS: tuple[str, ...] = ("drill", "ranked")

WINDOW = 50
PLACEMENT = 20
# You drop a tier only when form is this far below its threshold; you rise the moment you reach one.
DEMOTE_BUFFER = 3.0
RECENT_POINTS = 20
DAY_MS = 86_400_000

# What counts, and how much. A source that is not here (the practice table's preflop hands, an old client's "table")
# counts for nothing. Each source feeds the track of the same name.
SOURCE_WEIGHT: dict[str, float] = {"drill": 1.0, "ranked": 1.0}

# Each track's tiers: (name, lowest form that reaches it), lowest first. Set from apps/api/scripts/rank_calibration.py
# (docs/rank-mvp.md 3.4, docs/ranked-6max.md): on the Drill a random player lands near 33 (Bronze), one who picks the
# solver's favorite 60% of the time near 73 (Gold), 75% near 83 (Platinum), 90% near 94 (Diamond). Ranked has its own
# floors (PLACEHOLDERS until calibrated). Re-run the script if the deck, the pool or the grading changes.
TIERS_BY_TRACK: dict[str, tuple[tuple[str, float], ...]] = {
    "drill": (
        ("bronze", 0.0),
        ("silver", 45.0),
        ("gold", 60.0),
        ("platinum", 75.0),
        ("diamond", 88.0),
    ),
    "ranked": (
        ("bronze", 0.0),
        ("silver", 55.0),
        ("gold", 68.0),
        ("platinum", 80.0),
        ("diamond", 90.0),
    ),
}


@dataclass(frozen=True)
class Decision:
    source: str
    spot_id: str
    points: float  # 1, 0.5 or 0
    at: int  # client ms since the epoch
    id: str = ""


def _round1(x: float) -> float:
    """Round half up to one decimal. (Not round(): its ties go to even and JavaScript's do not.)"""
    return math.floor(x * 10 + 0.5) / 10


def _tier_index(form: float, tiers: tuple[tuple[str, float], ...]) -> int:
    idx = 0
    for i, (_, floor) in enumerate(tiers):
        if form >= floor:
            idx = i
    return idx


def weighted(decisions: Iterable[Decision]) -> list[tuple[float, float]]:
    """(points, weight) for every decision that counts, oldest first. A zero weight is dropped."""
    seen: set[tuple[str, str, int]] = set()
    out: list[tuple[float, float]] = []
    for d in sorted(decisions, key=lambda d: (d.at, d.id)):
        w = SOURCE_WEIGHT.get(d.source, 0.0)
        key = (d.source, d.spot_id, d.at // DAY_MS)
        if key in seen:
            w = 0.0
        seen.add(key)
        if w > 0:
            out.append((d.points, w))
    return out


def _form(window: list[tuple[float, float]]) -> float:
    total = sum(w for _, w in window)
    return sum(p * w for p, w in window) / total * 100.0


def rating_snapshot(decisions: Iterable[Decision], track: str) -> dict:
    """One track's rating, from the decisions of the source with the same name."""
    tiers = TIERS_BY_TRACK[track]
    counted = weighted(d for d in decisions if d.source == track)
    n = len(counted)
    tier_idx: int | None = None
    recent: list[float] = []
    for i in range(1, n + 1):
        form = _form(counted[max(0, i - WINDOW) : i])
        if i >= PLACEMENT:
            target = _tier_index(form, tiers)
            if tier_idx is None or target > tier_idx:
                tier_idx = target
            elif target < tier_idx and form < tiers[tier_idx][1] - DEMOTE_BUFFER:
                tier_idx = target
            recent.append(_round1(form))
    form_now = _round1(_form(counted[max(0, n - WINDOW) :])) if n >= PLACEMENT else None
    nxt = None
    if tier_idx is not None and tier_idx + 1 < len(tiers):
        nxt = {"tier": tiers[tier_idx + 1][0], "form_needed": tiers[tier_idx + 1][1]}
    return {
        "track": track,
        "tier": None if tier_idx is None else tiers[tier_idx][0],
        "form": form_now,
        "counted": n,
        "placement": {"done": min(n, PLACEMENT), "needed": PLACEMENT},
        "next": nxt,
        "recent_form": recent[-RECENT_POINTS:],
    }


def ratings(decisions: Iterable[Decision]) -> dict[str, dict]:
    """Both ratings."""
    ds = list(decisions)
    return {track: rating_snapshot(ds, track) for track in TRACKS}
