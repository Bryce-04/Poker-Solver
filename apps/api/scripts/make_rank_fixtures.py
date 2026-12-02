"""Writes the rating formula's shared test cases (apps/web/src/data/rank.fixtures.json).

Run from apps/api with the project venv active:

    python scripts/make_rank_fixtures.py

Each case is a list of decisions and the rating one track should give. The expected values are computed here with
app/rank.py, and BOTH apps/api/tests/test_rank.py and apps/web/src/lib/rank.test.ts check their own implementation against
the file, so the Python and TypeScript formulas cannot drift apart (and tests/test_rank.py checks the file is exactly what
this script writes). Every expected value in a case was also checked by hand; the note says how. If you change the formula
or a track's floors, change both implementations, then rerun this.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import rank  # noqa: E402

OUT = Path(__file__).resolve().parents[2] / "web" / "src" / "data" / "rank.fixtures.json"
DAY = rank.DAY_MS
T0 = 1_760_000_000_000 // DAY * DAY  # a UTC midnight


def seq(n, pts, source="drill", day=0, start=0, spot=None, step=1000):
    """n decisions of one source on one day, each on its own spot unless `spot` is given."""
    out = []
    for i in range(n):
        p = pts[i % len(pts)] if isinstance(pts, list) else pts
        out.append(
            {
                "id": f"{source}-{day}-{start + i:04d}",
                "source": source,
                "spotId": spot or f"s{start + i}",
                "points": p,
                "at": T0 + day * DAY + (start + i) * step,
            }
        )
    return out


def build() -> dict:
    cases = []

    def add(name, note, track, decisions):
        snap = rank.rating_snapshot([rank.Decision(d["source"], d["spotId"], d["points"], d["at"], d["id"]) for d in decisions], track)
        cases.append(
            {
                "name": name,
                "note": note,
                "track": track,
                "decisions": decisions,
                "expected": {
                    "tier": snap["tier"],
                    "form": snap["form"],
                    "counted": snap["counted"],
                    "placementDone": snap["placement"]["done"],
                    "nextTier": snap["next"]["tier"] if snap["next"] else None,
                    "nextFormNeeded": snap["next"]["form_needed"] if snap["next"] else None,
                    "recentForm": snap["recent_form"],
                },
            }
        )

    # ---- the Drill track: floors 45 / 60 / 75 / 88
    add("no decisions", "nothing yet: unranked, 0 of 20", "drill", [])
    add("19 perfect decisions is still placing", "one short of placement", "drill", seq(19, 1))
    add("20 perfect decisions place at diamond", "form 100, no tier above", "drill", seq(20, 1))
    add("20 misses place at bronze", "form 0, next is silver at 45", "drill", seq(20, 0))
    add("half credit everywhere", "20 decisions at 0.5 is form 50: silver (45 to 59) on the Drill", "drill", seq(20, 0.5))
    add("a spot repeated all day counts once", "30 answers to one spot on one day is one counted decision", "drill", seq(30, 1, spot="same"))
    add(
        "the same spot on different days counts each day",
        "20 days, one answer a day: all count",
        "drill",
        [d for day in range(20) for d in seq(1, 1, day=day, spot="same")],
    )
    add("only the last 50 count", "30 misses then 30 hits: the window holds 20 misses and 30 hits, form 60 (gold)", "drill", seq(30, 0) + seq(30, 1, start=30))
    add("input order does not matter", "the same 25 decisions, reversed: 15 of 25 is form 64 (gold)", "drill", list(reversed(seq(25, [1, 0.5, 0, 1]))))
    base = seq(20, [1, 1, 1, 0.5, 1, 1, 0.5, 1, 1, 0])  # 16 of 20: form 80
    add("reaching a tier is immediate", "20 decisions at form 80 place at platinum (75 and up)", "drill", base)
    add("a dip inside the buffer keeps the tier", "16 of 22 is form 72.7: under platinum's 75 but within the 3-point buffer, so it stays platinum", "drill", base + seq(2, 0, start=20))
    add("a deep dip drops the tier", "16 of 28 is form 57.1: more than 3 below platinum's 75, so it drops", "drill", base + seq(8, 0, start=20))

    # ---- what does not count
    add("the practice table's preflop hands count for nothing", "30 perfect table decisions: nothing counted on the Drill", "drill", seq(30, 1, source="table"))
    add("an old client's table decisions change nothing", "20 Drill hits and 30 table hits: only the 20 Drill hits count", "drill", seq(20, 1) + seq(30, 1, source="table", start=100))
    add("ranked decisions do not touch the Drill rating", "20 Drill hits and 20 ranked misses: the Drill rating is 20 counted at 100", "drill", seq(20, 1) + seq(20, 0, source="ranked", start=100))

    # ---- the ranked track: floors 55 / 68 / 80 / 90
    add("20 perfect ranked decisions place at diamond", "form 100", "ranked", seq(20, 1, source="ranked"))
    add("20 ranked misses place at bronze", "form 0, next is silver at 55", "ranked", seq(20, 0, source="ranked"))
    # 27 hits in 50, spread evenly (hit number k lands once 0.54 * k is reached), so the running form never passes 54.
    even54 = [int(0.54 * (i + 1)) - int(0.54 * i) for i in range(50)]
    add("the same 54% is silver on the Drill", "27 of 50, spread evenly, is form 54: silver on the Drill (45 to 59)", "drill", seq(50, even54))
    add(
        "...and bronze in ranked, which has its own floors",
        "the same 27 of 50 is form 54 and never reaches 55 on the way: bronze in ranked (silver starts at 55)",
        "ranked",
        seq(50, even54, source="ranked"),
    )
    rbase = seq(20, [1, 1, 1, 1, 0], source="ranked")  # 16 of 20: form 80
    add("ranked: reaching platinum at 80", "16 of 20 is form 80: platinum in ranked (80 to 89)", "ranked", rbase)
    add(
        "ranked: a dip of more than 3 below the floor drops the tier",
        "16 of 22 is form 72.7, 7 below platinum's 80 and past the 3-point buffer: it drops to gold (68 to 79)",
        "ranked",
        rbase + seq(2, 0, source="ranked", start=20),
    )
    five_in_a_row = [1, 1, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1]  # 17 of 20: form 85, platinum
    add(
        "ranked: a dip inside the buffer keeps the tier",
        "17 of 20 is form 85 (platinum); two misses make 17 of 22 = 77.3, under 80 but within 3 of it, so it stays platinum",
        "ranked",
        seq(20, five_in_a_row, source="ranked") + seq(2, 0, source="ranked", start=20),
    )
    sx = {"id": "r-x", "source": "ranked", "spotId": "same-spot", "points": 1, "at": T0 + 1000}
    add("a ranked spot repeated the same day counts once", "21 ranked decisions, two on one spot: 20 count", "ranked", seq(19, 1, source="ranked") + [sx, dict(sx, id="r-y", at=T0 + 2000)])
    add(
        "the same spot as a Drill decision does not cancel a ranked one",
        "the once-a-day rule is per source: a Drill answer and a ranked answer to one spot both count, in their own ratings",
        "ranked",
        [dict(sx, id="d-x", source="drill")] + seq(19, 1, source="ranked") + [sx],
    )
    add("the ranked rating ignores the Drill", "10 ranked hits and 30 Drill hits: 10 ranked counted, still placing", "ranked", seq(10, 1, source="ranked") + seq(30, 1, source="drill", start=200))
    add("the ranked rating ignores the practice table", "10 ranked hits and 30 table hits: 10 counted, still placing", "ranked", seq(10, 1, source="ranked") + seq(30, 1, source="table", start=200))

    return {
        "_comment": "Shared by lib/rank.test.ts and apps/api/tests/test_rank.py; written by apps/api/scripts/make_rank_fixtures.py. Points are 1, 0.5, 0.",
        "cases": cases,
    }


def render(data: dict) -> str:
    return json.dumps(data, indent=1) + "\n"


if __name__ == "__main__":
    OUT.write_text(render(build()), encoding="utf-8")
    for c in build()["cases"]:
        e = c["expected"]
        print(f'{c["track"]:6} {c["name"][:58]:58} tier={e["tier"]!s:9} form={e["form"]!s:6} counted={e["counted"]}')
