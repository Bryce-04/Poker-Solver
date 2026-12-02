"""The rank: how good your decisions have been, rated against the solver (docs/rank-mvp.md).

Pure functions, no database and no clock. The same formula is in apps/web/src/lib/rank.ts and both
run apps/web/src/data/rank.fixtures.json, so they cannot drift apart. Change the two together.

A decision scores 1 (best), 0.5 (good) or 0 (miss), the Drill's own grades. Each counts with a weight:
the source's weight (the practice table is graded against approximate charts, not the solver, so it
counts for less; a ranked set, dealt and graded by the server, counts in full), and zero for a spot already
seen from the same source earlier the same UTC day (no grinding one spot). The "once a day" rule is per source,
so practising a spot in the morning does not cancel it when a ranked set deals it that evening.
Form is the weighted average over the last WINDOW counted decisions, as a percentage. You are unranked
until PLACEMENT decisions have counted. The tier follows the form, with a buffer on the way down so it
does not flicker around a threshold.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Iterable, Literal

Source = Literal["drill", "table"]

WINDOW = 50
PLACEMENT = 20
# You drop a tier only when form is this far below its threshold; you rise the moment you reach one.
DEMOTE_BUFFER = 3.0
RECENT_POINTS = 20
DAY_MS = 86_400_000

SOURCE_WEIGHT: dict[str, float] = {"drill": 1.0, "table": 0.5, "ranked": 1.0}

# Set from apps/api/scripts/rank_calibration.py over the real Drill deck (docs/rank-mvp.md 3.4): a random
# player lands near 33 (Bronze), one who picks the solver's favorite 60% of the time near 74 (Gold), 75%
# near 84 (Platinum), 90% near 94 (Diamond). Re-run it if the deck or the grading changes.
# (name, lowest form that reaches it), lowest tier first.
TIERS: tuple[tuple[str, float], ...] = (
    ("bronze", 0.0),
    ("silver", 45.0),
    ("gold", 60.0),
    ("platinum", 75.0),
    ("diamond", 88.0),
)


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


def _tier_index(form: float) -> int:
    idx = 0
    for i, (_, floor) in enumerate(TIERS):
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


def rank_snapshot(decisions: Iterable[Decision]) -> dict:
    counted = weighted(decisions)
    n = len(counted)
    tier_idx: int | None = None
    recent: list[float] = []
    for i in range(1, n + 1):
        form = _form(counted[max(0, i - WINDOW) : i])
        if i >= PLACEMENT:
            target = _tier_index(form)
            if tier_idx is None or target > tier_idx:
                tier_idx = target
            elif target < tier_idx and form < TIERS[tier_idx][1] - DEMOTE_BUFFER:
                tier_idx = target
            recent.append(_round1(form))
    form_now = _round1(_form(counted[max(0, n - WINDOW) :])) if n >= PLACEMENT else None
    nxt = None
    if tier_idx is not None and tier_idx + 1 < len(TIERS):
        nxt = {"tier": TIERS[tier_idx + 1][0], "form_needed": TIERS[tier_idx + 1][1]}
    return {
        "tier": None if tier_idx is None else TIERS[tier_idx][0],
        "form": form_now,
        "counted": n,
        "placement": {"done": min(n, PLACEMENT), "needed": PLACEMENT},
        "next": nxt,
        "recent_form": recent[-RECENT_POINTS:],
    }


def ranked_snapshot(decisions: Iterable[Decision]) -> dict:
    """The same rating over ranked-set decisions only (docs/ranked-6max.md section 6). Ranked decisions are graded
    by the server; the Drill's and the practice table's are graded in the app, so a public leaderboard uses this
    and never the personal rank."""
    return rank_snapshot(d for d in decisions if d.source == "ranked")
