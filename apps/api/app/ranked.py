"""Ranked sets: the spots, their right answers, and how a set is dealt (docs/ranked-6max.md).

Pure functions, no database and no clock. A *spot* is one preflop decision named by what it is (`kind`, who is `hero`,
the `opponent` you face, your `hand`), exactly the web app's `SpotRef` (apps/web/src/lib/practiceTable.ts). Its right
answer is a lookup in the same reference charts the practice table grades against, so the server can grade a ranked set
without simulating a hand.

The chart data is not copied: it is built from `app.reference_charts` and `app.preflop_ranges`, the same functions
`scripts/make_open_ranges.py` and `scripts/make_preflop_pairs.py` use to write the JSON the web app ships (and
`tests/test_ranked.py` checks the two agree). The web's `nodeFor` and this module's `correct` are two graders of one
chart, so they are held together by a committed fixture, `apps/web/src/data/ranked-pool.fixtures.json`, that both sides
test against (`scripts/make_ranked_pool.py` writes it). If you change the charts, the dealing rules or `neighbours`,
change both sides and regenerate the fixture.

The pool is every spot that is a *close call*: a hand one step away on the 13x13 grid gets a different answer at the same
spot, so it sits on the edge of a range (72o first in from UTG is not one; K9s is). Same rule as the web's `isCloseCall`.
"""

from __future__ import annotations

import random
from dataclasses import dataclass
from functools import lru_cache

RANKS = "AKQJT98765432"
OPEN_SEATS = ("UTG", "HJ", "CO", "BTN", "SB")

SET_SIZE = 15
# How a set of SET_SIZE is made up. Defending a raise is the commonest decision, so it and opening lead; facing a
# 3-bet or a 4-bet is rarer and gets fewer slots. (Every kind here is a close call.)
COMPOSITION: dict[str, int] = {"open": 5, "vs-open": 5, "vs-3bet": 3, "vs-4bet": 2}

OPTIONS: dict[str, tuple[str, ...]] = {
    "open": ("fold", "raise"),
    "vs-open": ("fold", "call", "raise"),
    "vs-3bet": ("fold", "call", "raise"),
    "vs-4bet": ("fold", "call"),
}


@dataclass(frozen=True)
class Spot:
    kind: str
    hero: str
    opponent: str | None
    hand: str

    @property
    def id(self) -> str:
        """The id the web app uses for a table decision: `{kind}:{hero}:{opponent or -}:{hand}` (<= 64 characters)."""
        return f"{self.kind}:{self.hero}:{self.opponent or '-'}:{self.hand}"

    def as_dict(self) -> dict:
        return {"kind": self.kind, "hero": self.hero, "opponent": self.opponent, "hand": self.hand}


# --- the chart data ----------------------------------------------------------------------------------


@lru_cache(maxsize=1)
def opens() -> dict[str, frozenset[str]]:
    """Opening range per seat (what scripts/make_open_ranges.py writes)."""
    from .reference_charts import REFERENCE_CHARTS

    out: dict[str, frozenset[str]] = {}
    for seat in OPEN_SEATS:
        (range_,) = REFERENCE_CHARTS[f"{seat.lower()}_open_100bb"].ranges.values()
        out[seat] = frozenset(range_)
    return out


@lru_cache(maxsize=1)
def pairs() -> dict[str, dict[str, frozenset[str]]]:
    """Per `opener>defender` pair, the five ranges a hand is graded with (what scripts/make_preflop_pairs.py writes)."""
    from .preflop_ranges import (
        PAIR_RANGES,
        call_vs_3bet_range,
        call_vs_4bet_range,
        flat_range,
        four_bet_range,
        three_bet_range,
    )

    return {
        f"{opener.value}>{defender.value}": {
            "flat": frozenset(flat_range(opener, defender)),
            "threeBet": frozenset(three_bet_range(opener, defender)),
            "callVs3": frozenset(call_vs_3bet_range(opener, defender)),
            "fourBet": frozenset(four_bet_range(opener, defender)),
            "callVs4": frozenset(call_vs_4bet_range(opener, defender)),
        }
        for opener, defender in PAIR_RANGES
    }


def _pair(kind: str, hero: str, opponent: str | None) -> dict[str, frozenset[str]]:
    """The pair a spot is graded with. Who is the opener depends on the kind (as in the web's `nodeFor`): you defend
    in `vs-open` and `vs-4bet` (opener = the opponent), and you are the opener in `vs-3bet` (opener = you)."""
    key = f"{hero}>{opponent}" if kind == "vs-3bet" else f"{opponent}>{hero}"
    return pairs()[key]


# --- right answers -----------------------------------------------------------------------------------


def correct(spot: Spot) -> str:
    """What the charts say to do at this spot."""
    if spot.kind == "open":
        return "raise" if spot.hand in opens()[spot.hero] else "fold"
    p = _pair(spot.kind, spot.hero, spot.opponent)
    if spot.kind == "vs-open":
        return "raise" if spot.hand in p["threeBet"] else "call" if spot.hand in p["flat"] else "fold"
    if spot.kind == "vs-3bet":
        return "raise" if spot.hand in p["fourBet"] else "call" if spot.hand in p["callVs3"] else "fold"
    if spot.kind == "vs-4bet":
        return "call" if spot.hand in p["callVs4"] else "fold"
    raise ValueError(f"unknown kind {spot.kind!r}")


def grade(spot: Spot, action: str) -> tuple[bool, str]:
    """(was it right, the right action). An action the spot doesn't offer is an error, not a miss."""
    if action not in OPTIONS[spot.kind]:
        raise ValueError(f"{action!r} is not an option at a {spot.kind} spot")
    best = correct(spot)
    return action == best, best


# --- close calls and the pool ------------------------------------------------------------------------


def neighbours(label: str) -> list[str]:
    """One step on the 13x13 grid (the web's `neighbours`). A pair's neighbours are the pairs just above and below;
    other hands step one rank up or down on either card, and flip between suited and offsuit."""
    if len(label) == 2:
        i = RANKS.index(label[0])
        return [RANKS[j] * 2 for j in (i - 1, i + 1) if 0 <= j < 13]
    hi, lo, kind = RANKS.index(label[0]), RANKS.index(label[1]), label[2]
    out = [
        f"{RANKS[h]}{RANKS[l]}{kind}"
        for h, l in ((hi - 1, lo), (hi + 1, lo), (hi, lo - 1), (hi, lo + 1))
        if 0 <= h < 13 and 0 <= l < 13 and h < l
    ]
    return out + [f"{label[0]}{label[1]}{'o' if kind == 's' else 's'}"]


@lru_cache(maxsize=1)
def all_hands() -> tuple[str, ...]:
    out: list[str] = []
    for i in range(13):
        for j in range(i, 13):
            if i == j:
                out.append(RANKS[i] * 2)
            else:
                out += [f"{RANKS[i]}{RANKS[j]}s", f"{RANKS[i]}{RANKS[j]}o"]
    return tuple(out)


def is_close_call(spot: Spot) -> bool:
    want = correct(spot)
    return any(correct(Spot(spot.kind, spot.hero, spot.opponent, n)) != want for n in neighbours(spot.hand))


def _situations() -> list[tuple[str, str, str | None]]:
    """Every (kind, hero, opponent) the charts can grade, in a fixed order."""
    out: list[tuple[str, str, str | None]] = [("open", seat, None) for seat in OPEN_SEATS]
    for key in pairs():
        opener, defender = key.split(">")
        out += [("vs-open", defender, opener), ("vs-3bet", opener, defender), ("vs-4bet", defender, opener)]
    return out


@lru_cache(maxsize=1)
def pool() -> tuple[Spot, ...]:
    """Every close-call spot, sorted by id (a fixed order, so a seed always deals the same set)."""
    spots = [
        Spot(kind, hero, opponent, hand)
        for kind, hero, opponent in _situations()
        for hand in all_hands()
        if is_close_call(Spot(kind, hero, opponent, hand))
    ]
    return tuple(sorted(spots, key=lambda s: s.id))


# --- dealing a set -----------------------------------------------------------------------------------


def deal_set(seed: int, seen: frozenset[str] | set[str] = frozenset()) -> list[Spot]:
    """A set of SET_SIZE close calls: `COMPOSITION` of each kind, no spot twice, in a shuffled order. It prefers spots whose id
    isn't in `seen` (what this player faced lately) and falls back to seen ones only if a kind has too few unseen.
    The same seed and `seen` always deal the same set."""
    rng = random.Random(seed)
    chosen: list[Spot] = []
    for kind, n in COMPOSITION.items():
        of_kind = [s for s in pool() if s.kind == kind]
        fresh = [s for s in of_kind if s.id not in seen]
        stale = [s for s in of_kind if s.id in seen]
        take = rng.sample(fresh, min(n, len(fresh)))
        if len(take) < n:
            take += rng.sample(stale, n - len(take))
        chosen += take
    rng.shuffle(chosen)
    return chosen
