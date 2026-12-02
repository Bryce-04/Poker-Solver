"""How the library drift tests compare a freshly solved street to the shipped one.

A single hand's strategy is NOT stable across machines: when a hand is nearly indifferent between actions, float
summation order (BLAS thread count, CPU) can land the solver on a different, equally good mix, and a hand moved by 14
points while both solves were within the accuracy target. So the tests do not compare hands one by one. They check what
would really go stale when the ranges, the bet menu, the flop lines or the solver change: the combos each player holds
(nearly the same list), the actions at every node (exactly), the pot and stacks, and each action's share across the whole
range (a few points, which a change in what the solver plays would move by far more).
"""

# Share of combos both lists must have in common. Re-solving the same flops on one BLAS thread instead of several gave an
# overlap as low as 0.906 on a river (a nearly indifferent hand took a line on one run and not the other) and 0.995 on a
# turn; a changed range, bet menu or flop line changes far more than that.
RANGE_OVERLAP = 0.85
# Points an action's frequency over the whole range may move, by street. Measured by re-solving six flops on one BLAS thread
# and comparing with the shipped (multi-thread) data: flop passes at 5; turns drifted by at most 5.6 (95% under 1.5) and rivers
# by at most 15.6 (95% under 3.6), because a river's ranges are narrowed twice from earlier equilibria that are not unique.
MEAN_TOLERANCE = {"flop": 5, "turn": 10, "river": 20}


def overlap(a: list[str], b: list[str]) -> float:
    return len(set(a) & set(b)) / max(len(a), len(b))


def mean_by_action(node: dict) -> list[float]:
    rows = node["p"]
    return [sum(r[k] for r in rows) / len(rows) for k in range(len(node["actions"]))]


def assert_still_what_is_shipped(shipped: dict, fresh: dict, regenerate: str, street: str = "flop") -> None:
    assert fresh["board"] == shipped["board"], f"the board or card draw changed: {regenerate}"
    if "potBb" in shipped:  # the flop library keeps its pot at the top of the file, not per board
        assert (fresh["potBb"], fresh["stackBb"]) == (shipped["potBb"], shipped["stackBb"]), regenerate
    assert fresh["exploitabilityPct"] <= 0.5 + 1e-9, "the solve no longer reaches the accuracy target"
    for side in ("oop", "ip"):
        assert overlap(fresh[side], shipped[side]) >= RANGE_OVERLAP, f"the {side} range changed: {regenerate}"
    assert set(fresh["nodes"]) == set(shipped["nodes"]), f"the nodes changed: {regenerate}"
    for name, node in shipped["nodes"].items():
        assert fresh["nodes"][name]["actions"] == node["actions"], f"stale actions at {name}: {regenerate}"
        for action, a, b in zip(node["actions"], mean_by_action(node), mean_by_action(fresh["nodes"][name])):
            assert abs(a - b) <= MEAN_TOLERANCE[street], f"{name} {action}: {a:.1f}% shipped, {b:.1f}% now; {regenerate}"
