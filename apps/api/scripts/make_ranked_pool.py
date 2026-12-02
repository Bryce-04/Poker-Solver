"""Writes the ranked pool's parity fixture (apps/web/src/data/ranked-pool.fixtures.json).

Run from apps/api with the project venv active:

    python scripts/make_ranked_pool.py

Every close-call spot a ranked set can deal (app/ranked.py) with its right answer. The web app's `nodeFor` /
`isCloseCall` (lib/practiceTable.ts) and the server's `ranked.correct` / `ranked.pool` are two graders of one chart;
lib/rankedPool.test.ts checks the web side against this file and tests/test_ranked.py checks the server side, so CI
fails if either drifts. Rerun this after changing the charts, `neighbours` or the close-call rule, on BOTH sides.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import ranked  # noqa: E402

OUT = Path(__file__).resolve().parents[2] / "web" / "src" / "data" / "ranked-pool.fixtures.json"


def build() -> dict:
    return {
        "_comment": "Every ranked close-call spot [id, right action]. Written by apps/api/scripts/make_ranked_pool.py; "
        "checked by lib/rankedPool.test.ts and apps/api/tests/test_ranked.py. See docs/ranked-6max.md.",
        "options": {kind: list(options) for kind, options in ranked.OPTIONS.items()},
        "spots": [[s.id, ranked.correct(s)] for s in ranked.pool()],
    }


def render(data: dict) -> str:
    """One spot per line, so a change to the charts reads as a readable diff."""
    head = json.dumps({k: v for k, v in data.items() if k != "spots"}, indent=1)[:-2]
    rows = ",\n".join(f"  {json.dumps(row)}" for row in data["spots"])
    return f'{head},\n "spots": [\n{rows}\n ]\n}}\n'


if __name__ == "__main__":
    OUT.write_text(render(build()), encoding="utf-8")
    print(f"wrote {OUT} ({len(ranked.pool())} spots)")
