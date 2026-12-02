// The web side of the ranked parity check (docs/ranked-6max.md): the practice table's own engine (nodeFor, isCloseCall) must
// agree with the server's pool and grader (apps/api/app/ranked.py) on every close-call spot and its right answer. The
// server side runs the same fixture in apps/api/tests/test_ranked.py, so CI fails if either drifts.
import { describe, expect, it } from "vitest";
import fixture from "../data/ranked-pool.fixtures.json";
import { PAIR_KEYS, isCloseCall, neighbours, nodeFor, type NodeKind, type Seat } from "./practiceTable";

const RANKS = "AKQJT98765432";
const LABELS = [...RANKS].flatMap((a, i) =>
  [...RANKS].flatMap((b, j) => (i === j ? [`${a}${b}`] : i < j ? [`${a}${b}s`, `${a}${b}o`] : [])),
);
const OPEN_SEATS: Seat[] = ["UTG", "HJ", "CO", "BTN", "SB"];

/** Every situation the charts can grade, as the server enumerates them (ranked.py `_situations`). */
const SITUATIONS: Array<[NodeKind, Seat, Seat | null]> = [
  ...OPEN_SEATS.map((s): [NodeKind, Seat, Seat | null] => ["open", s, null]),
  ...PAIR_KEYS.flatMap(([opener, defender]): Array<[NodeKind, Seat, Seat | null]> => [
    ["vs-open", defender, opener],
    ["vs-3bet", opener, defender],
    ["vs-4bet", defender, opener],
  ]),
];

describe("the ranked pool, from the web's own engine", () => {
  const fromWeb: Array<[string, string]> = [];
  const optionsByKind: Record<string, string[]> = {};
  for (const [kind, hero, opponent] of SITUATIONS) {
    for (const hand of LABELS) {
      const node = nodeFor({ kind, hero, opponent, hand });
      optionsByKind[kind] = node.options;
      if (isCloseCall(node)) fromWeb.push([`${kind}:${hero}:${opponent ?? "-"}:${hand}`, node.correct]);
    }
  }
  fromWeb.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  it("is the same set of spots as the server's", () => {
    expect(fromWeb.map((r) => r[0])).toEqual(fixture.spots.map((r) => r[0]));
  });

  it("gives every spot the same right answer as the server", () => {
    expect(fromWeb).toEqual(fixture.spots);
  });

  it("offers the same options at each kind of spot", () => {
    expect(optionsByKind).toEqual(fixture.options);
  });

  it("has ids the decisions table accepts (letters, digits, : _ . | / -, at most 64)", () => {
    for (const [id] of fixture.spots) expect(id).toMatch(/^[A-Za-z0-9_.:|/-]{1,64}$/);
  });
});

describe("neighbours", () => {
  // The same cases are asserted in apps/api/tests/test_ranked.py.
  it("steps one place on the grid, as the server's does", () => {
    expect(neighbours("AA")).toEqual(["KK"]);
    expect(neighbours("22")).toEqual(["33"]);
    expect(neighbours("KK")).toEqual(["AA", "QQ"]);
    expect(neighbours("AKs")).toEqual(["AQs", "AKo"]);
    expect(neighbours("T9o")).toEqual(["J9o", "T8o", "T9s"]);
  });
});
