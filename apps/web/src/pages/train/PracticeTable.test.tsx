import { fireEvent, render } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { localRank, pendingCount } from "../../lib/decisionLog";
import { PracticeTable } from "./PracticeTable";

const GUEST_KEY = "poker-solver.rank.v1";

function open() {
  return render(<PracticeTable filter="open" onFilter={() => {}} onExit={() => {}} seed={7} />);
}

describe("PracticeTable and the rank", () => {
  beforeEach(() => localStorage.clear());

  it("records every decision you make as a table decision, right = 1 point, wrong = 0", () => {
    open();
    expect(pendingCount(null)).toBe(0);
    fireEvent.click(document.querySelector(".train__choice") as HTMLElement);
    const log = JSON.parse(localStorage.getItem(GUEST_KEY) as string);
    expect(log.decisions).toHaveLength(1);
    const [d] = log.decisions;
    expect(d.source).toBe("table");
    expect([0, 1]).toContain(d.points); // the table has no middle grade
    expect(d.spotId).toMatch(/^[A-Za-z0-9_.:|/-]{1,64}$/); // what the server accepts
    expect(pendingCount(null)).toBe(1);
    expect(localRank(null).counted).toBe(1);
  });

  it("records nothing until you choose, and only once per decision", () => {
    open();
    expect(localStorage.getItem(GUEST_KEY)).toBeNull();
    const choice = document.querySelector(".train__choice") as HTMLElement;
    fireEvent.click(choice);
    // The choices are replaced by feedback, so a second tap on the old button can't record again.
    fireEvent.click(choice);
    expect(pendingCount(null)).toBe(1);
  });
});
