import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import pool from "../../data/ranked-pool.fixtures.json";
import {
  dealRankedSet,
  fetchRank,
  fetchRankedRating,
  getRankedSet,
  listRankedSets,
  postDecisions,
  submitRankedSet,
  type RankedAnswer,
  type RankedRating,
  type RankedSet,
  type RankedSubmit,
} from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useOpenAccountSheet } from "../../lib/mobileShell";
import type { RankSnapshot } from "../../lib/rank";
import { readHeld, saveHeld } from "../../lib/rankedHeld";
import { RankedTable } from "./RankedTable";

vi.mock("../../lib/api", () => ({
  dealRankedSet: vi.fn(),
  getRankedSet: vi.fn(),
  submitRankedSet: vi.fn(),
  fetchRankedRating: vi.fn(),
  listRankedSets: vi.fn(),
  askCoach: vi.fn(),
  fetchRank: vi.fn(),
  postDecisions: vi.fn(),
}));
vi.mock("../../lib/auth", () => ({ useAuth: vi.fn() }));
vi.mock("../../lib/mobileShell", () => ({ useOpenAccountSheet: vi.fn(() => null) }));

const ACCOUNT = "a@b.c";
const snap = (over: Partial<RankSnapshot> = {}): RankSnapshot => ({
  tier: null,
  form: null,
  counted: 0,
  placement: { done: 0, needed: 20 },
  next: null,
  recentForm: [],
  ...over,
});
const ranked = (over: Partial<RankSnapshot> = {}) =>
  snap({ tier: "silver", form: 52, counted: 40, placement: { done: 20, needed: 20 }, next: { tier: "gold", formNeeded: 60 }, ...over });

/** Fifteen real spots from the shared pool: five of each of the first three kinds, so every kind of table is drawn. */
const SPOTS = (() => {
  const picked: Array<[string, string]> = [];
  for (const kind of ["open", "vs-open", "vs-3bet"]) {
    picked.push(...(pool.spots as Array<[string, string]>).filter(([id]) => id.startsWith(`${kind}:`)).filter((_, i) => i % 9 === 0).slice(0, 5));
  }
  return picked.map(([id, correct]) => {
    const [kind, hero, opponent, hand] = id.split(":");
    return { spot: { kind, hero, opponent: opponent === "-" ? null : opponent, hand }, correct };
  });
})();

const makeSet = (id = "set-1"): RankedSet => ({
  id,
  spots: SPOTS.map((s) => s.spot) as RankedSet["spots"],
  clock: { perSpotMs: 15_000, bankMs: 30_000 },
  dealtAt: 1000,
  expiresAt: 1_800_000,
});

/** What the server would send back: each answer graded against the chart. */
const graded = (answers: readonly RankedAnswer[], over: Partial<RankedSubmit> = {}): RankedSubmit => {
  const results = SPOTS.map((s, i) => {
    const a = answers.find((x) => x.spot === i);
    const action = a?.action ?? null;
    return { spot: i, action, correct: action === s.correct, best: s.correct };
  });
  return {
    results,
    correct: results.filter((r) => r.correct).length,
    total: results.length,
    rankBefore: snap({ counted: 5, placement: { done: 5, needed: 20 } }),
    rankAfter: snap({ counted: 20, placement: { done: 15, needed: 20 } }),
    rankedBefore: snap(),
    rankedAfter: snap({ counted: 15, placement: { done: 15, needed: 20 } }),
    ...over,
  };
};

const mockDeal = vi.mocked(dealRankedSet);
const mockGet = vi.mocked(getRankedSet);
const mockSubmit = vi.mocked(submitRankedSet);
const mockRating = vi.mocked(fetchRankedRating);
const mockHistory = vi.mocked(listRankedSets);

const rating = (over: Partial<RankedRating> = {}): RankedRating => ({ ranked: ranked(), setsToday: 2, maxSetsPerDay: 10, ...over });

function open(onExit = vi.fn()) {
  render(<RankedTable onExit={onExit} />);
  return { onExit };
}
const choices = () => document.querySelectorAll<HTMLElement>(".train__choice");
const answerNext = () => fireEvent.click(choices()[0]);
const answerAll = (n = SPOTS.length) => {
  for (let i = 0; i < n; i++) answerNext();
};
async function startSet(setId = "set-1") {
  mockDeal.mockResolvedValue({ kind: "ok", value: makeSet(setId) });
  open();
  fireEvent.click(await screen.findByRole("button", { name: /start a set/i }));
  await screen.findByText(/hand 1 of 15/i);
}

beforeEach(() => {
  window.localStorage.clear();
  for (const m of [mockDeal, mockGet, mockSubmit, mockRating, mockHistory]) m.mockReset();
  vi.mocked(fetchRank).mockReset().mockResolvedValue({ kind: "network-error" });
  vi.mocked(postDecisions).mockReset().mockResolvedValue({ kind: "network-error" });
  vi.mocked(useAuth).mockReturnValue({ status: "signed-in", email: ACCOUNT });
  vi.mocked(useOpenAccountSheet).mockReturnValue(null);
  mockRating.mockResolvedValue({ kind: "ok", value: rating() });
  mockHistory.mockResolvedValue({ kind: "ok", value: [] });
  mockSubmit.mockImplementation(async (_id, answers) => ({ kind: "ok", value: graded(answers) }));
});
afterEach(() => vi.useRealTimers());

describe("the start screen", () => {
  it("needs an account, says why, and doesn't deal anything signed out", () => {
    vi.mocked(useAuth).mockReturnValue({ status: "signed-out", email: null });
    open();
    expect(screen.getByText(/need an account/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /start a set/i })).not.toBeInTheDocument();
    expect(mockDeal).not.toHaveBeenCalled();
    expect(mockRating).not.toHaveBeenCalled();
  });

  it("offers to sign in where the shell has a sign-in sheet, and points to the sidebar where it doesn't", async () => {
    vi.mocked(useAuth).mockReturnValue({ status: "signed-out", email: null });
    const sheet = vi.fn();
    vi.mocked(useOpenAccountSheet).mockReturnValue(sheet);
    open();
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(sheet).toHaveBeenCalledTimes(1);
  });

  it("states the rules and your Ranked rating, and says how much of today is used", async () => {
    open();
    expect(await screen.findByText(/silver · 52%/i)).toBeInTheDocument();
    expect(screen.getByText(/8 points to gold/i)).toBeInTheDocument();
    expect(screen.getByText(/15 seconds/i)).toBeInTheDocument();
    expect(screen.getByText(/no answers until the end/i)).toBeInTheDocument();
    expect(screen.getByText(/2 of 10 sets today/i)).toBeInTheDocument();
    expect(screen.getByText(/isn't proctored/i)).toBeInTheDocument(); // the honest limit is on the screen
  });

  it("says how many hands it takes to place when there is no rating yet", async () => {
    mockRating.mockResolvedValue({ kind: "ok", value: rating({ ranked: snap({ counted: 5, placement: { done: 5, needed: 20 } }) }) });
    open();
    expect(await screen.findByText(/unranked/i)).toBeInTheDocument();
    expect(screen.getByText(/15 more ranked hands to place/i)).toBeInTheDocument();
  });

  it("can still be played when the rating can't be loaded", async () => {
    mockRating.mockResolvedValue({ kind: "network-error" });
    open();
    expect(await screen.findByText(/couldn't load your rating/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /start a set/i })).toBeEnabled();
  });

  it("turns Start off at the daily limit and says so", async () => {
    mockRating.mockResolvedValue({ kind: "ok", value: rating({ setsToday: 10 }) });
    open();
    expect(await screen.findByText(/limit of ranked sets for today/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /start a set/i })).toBeDisabled();
  });

  it("remembers the relaxed clock setting", async () => {
    open();
    await userEvent.click(await screen.findByLabelText(/relaxed clock/i));
    expect(window.localStorage.getItem("poker-solver.ranked.relaxed.v1")).toBe("1");
  });

  it("lists recent sets with their scores", async () => {
    mockHistory.mockResolvedValue({
      kind: "ok",
      value: [{ id: "a", dealtAt: Date.UTC(2026, 11, 1, 12), status: "submitted", correct: 12, total: 15 }],
    });
    open();
    expect(await screen.findByText("12 of 15")).toBeInTheDocument();
  });
});

describe("playing a set", () => {
  it("shows the first hand with its options, a clock and a bank", async () => {
    await startSet();
    expect(screen.getByRole("timer")).toBeInTheDocument();
    expect(screen.getByText(/bank 30s/i)).toBeInTheDocument();
    expect(screen.getByText("15s")).toBeInTheDocument();
    expect(screen.getByLabelText(/your hand/i)).toBeInTheDocument();
    expect(choices().length).toBeGreaterThanOrEqual(2);
  });

  it("never says right or wrong, and never shows the chart's answer or an explanation, while you play", async () => {
    await startSet();
    for (let i = 0; i < SPOTS.length - 1; i++) {
      answerNext();
      const page = document.body.textContent ?? "";
      expect(page).not.toMatch(/Right\.|Not quite|The chart says|approximate reference ranges/);
    }
    expect(screen.getByText(/hand 15 of 15/i)).toBeInTheDocument();
  });

  it("moves to the next hand as soon as you answer", async () => {
    await startSet();
    answerNext();
    expect(screen.getByText(/hand 2 of 15/i)).toBeInTheDocument();
  });

  it("holds each answer on the device as it is given, so closing the app loses nothing", async () => {
    await startSet();
    answerNext();
    answerNext();
    answerNext();
    const held = readHeld(ACCOUNT, "set-1");
    expect(held.map((a) => a.spot)).toEqual([0, 1, 2]);
    expect(held.every((a) => typeof a.action === "string" && a.ms >= 0)).toBe(true);
  });

  it("never records a decision on the device itself: only the server writes ranked decisions", async () => {
    await startSet();
    answerAll();
    await screen.findByText(/of 15/i);
    // (Opening the rank panel makes an empty log; what matters is that no decision is in it.)
    for (const key of [`poker-solver.rank.v1:${ACCOUNT}`, "poker-solver.rank.v1"]) {
      const raw = window.localStorage.getItem(key);
      expect(raw === null || JSON.parse(raw).decisions.length === 0).toBe(true);
    }
  });

  it("doubles the clock when the relaxed setting is on", async () => {
    window.localStorage.setItem("poker-solver.ranked.relaxed.v1", "1");
    await startSet();
    expect(screen.getByText("30s")).toBeInTheDocument();
    expect(screen.getByText(/bank 60s/i)).toBeInTheDocument();
  });

  it("leaving mid-set goes back to the start, and starting again picks the same set up where it was left", async () => {
    await startSet();
    answerNext();
    answerNext();
    fireEvent.click(screen.getByRole("button", { name: /leave this set/i }));
    expect(await screen.findByRole("button", { name: /start a set/i })).toBeInTheDocument();
    mockDeal.mockResolvedValue({ kind: "error", status: 409, message: "You have a set in progress.", activeSetId: "set-1" });
    mockGet.mockResolvedValue({ kind: "ok", value: makeSet("set-1") });
    fireEvent.click(screen.getByRole("button", { name: /start a set/i }));
    expect(await screen.findByText(/hand 3 of 15/i)).toBeInTheDocument();
    expect(mockGet).toHaveBeenCalledWith("set-1");
  });
});

describe("the shot clock", () => {
  it("counts down, spends the bank after the hand's own time, and a timeout is a miss that moves on", async () => {
    vi.useFakeTimers();
    mockDeal.mockResolvedValue({ kind: "ok", value: makeSet() });
    open();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(screen.getByRole("button", { name: /start a set/i }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText(/hand 1 of 15/i)).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(screen.getByText("5s")).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000); // the hand's last 5s, then 3s of the bank
    });
    expect(screen.getByText(/using your bank/i)).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(27_100); // the rest of the bank
    });
    expect(screen.getByText(/hand 2 of 15/i)).toBeInTheDocument();
    const held = readHeld(ACCOUNT, "set-1");
    expect(held).toHaveLength(1);
    expect(held[0]).toMatchObject({ spot: 0, action: null }); // a timeout is sent as null
    expect(held[0].ms).toBeGreaterThanOrEqual(45_000);
  });
});

describe("sending the set", () => {
  it("sends every answer in order, then shows the score, your rank change and the Ranked rating", async () => {
    await startSet();
    answerAll();
    await waitFor(() => expect(mockSubmit).toHaveBeenCalledTimes(1));
    const [id, sent] = mockSubmit.mock.calls[0];
    expect(id).toBe("set-1");
    expect(sent).toHaveLength(15);
    expect(sent.map((a) => a.spot)).toEqual([...Array(15).keys()]);
    expect(await screen.findByText(/^of 15$/)).toBeInTheDocument();
    // The rank change comes from the result itself (nothing is synced for it).
    expect(within(screen.getByRole("region", { name: "Your rank" })).getByText(/placement: 15 of 20/i)).toBeInTheDocument();
    // One clear line for the Ranked rating (the personal rank change is the panel above it, so nothing is said twice).
    expect(screen.getByLabelText(/ranked rating/i).textContent).toMatch(/Ranked rating:\s*15 of 20 ranked hands to place$/);
    expect(readHeld(ACCOUNT, "set-1")).toEqual([]); // cleared once the server has it
  });

  it("holds the answers and offers a retry when the server can't be reached, then succeeds", async () => {
    mockSubmit.mockResolvedValueOnce({ kind: "network-error" });
    await startSet();
    answerAll();
    expect(await screen.findByText(/couldn't reach the server\. your answers are saved on this device/i)).toBeInTheDocument();
    expect(readHeld(ACCOUNT, "set-1")).toHaveLength(15);
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByText(/^of 15$/)).toBeInTheDocument();
    expect(mockSubmit).toHaveBeenCalledTimes(2);
    expect(mockSubmit.mock.calls[1][1]).toEqual(mockSubmit.mock.calls[0][1]); // the same answers, not new ones
  });

  it("says the sign-in expired (and keeps the answers) when the server refuses the login", async () => {
    mockSubmit.mockResolvedValueOnce({ kind: "signed-out" });
    await startSet();
    answerAll();
    expect(await screen.findByText(/your sign-in expired/i)).toBeInTheDocument();
    expect(readHeld(ACCOUNT, "set-1")).toHaveLength(15);
  });

  it("explains a set that was already graded or expired, and doesn't offer a pointless retry", async () => {
    mockSubmit.mockResolvedValueOnce({ kind: "error", status: 410, message: "That set expired before it was submitted." });
    await startSet();
    answerAll();
    expect(await screen.findByText(/expired before it was submitted/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /try again/i })).not.toBeInTheDocument();
    expect(readHeld(ACCOUNT, "set-1")).toEqual([]);
  });

  it("sends a resumed set that was fully answered straight to grading", async () => {
    saveHeld(
      ACCOUNT,
      "set-1",
      SPOTS.map((_, i) => ({ spot: i, action: "fold", ms: 2000 })),
    );
    mockDeal.mockResolvedValue({ kind: "error", status: 409, message: "open", activeSetId: "set-1" });
    mockGet.mockResolvedValue({ kind: "ok", value: makeSet() });
    open();
    fireEvent.click(await screen.findByRole("button", { name: /start a set/i }));
    expect(await screen.findByText(/^of 15$/)).toBeInTheDocument();
    expect(mockSubmit).toHaveBeenCalledTimes(1);
  });
});

describe("the review", () => {
  async function finish(pick: (i: number) => "right" | "wrong") {
    mockSubmit.mockImplementation(async (_id, answers) => ({
      kind: "ok",
      value: graded(answers.map((a) => ({ ...a, action: pick(a.spot) === "right" ? SPOTS[a.spot].correct : "__wrong__" }))),
    }));
    await startSet();
    answerAll();
    await screen.findByText(/^of 15$/);
  }

  it("is the first place an answer shows: every hand, what the chart says, and why", async () => {
    await finish((i) => (i % 3 === 0 ? "wrong" : "right"));
    const review = screen.getByRole("region", { name: /review your set/i });
    const items = review.querySelectorAll("details");
    expect(items).toHaveLength(15);
    expect(within(review).getAllByText(/✗ Missed/)).toHaveLength(5);
    expect(within(review).getAllByText(/✓ Right/)).toHaveLength(10);
    expect(within(review).getAllByText(/approximate reference ranges/i).length).toBeGreaterThan(0); // the explanations
    expect(within(review).getAllByText(/the chart says/i).length).toBe(5); // only said for the ones you missed
  });

  it("opens the missed hands and leaves the right ones closed", async () => {
    await finish((i) => (i === 4 ? "wrong" : "right"));
    const items = [...screen.getByRole("region", { name: /review your set/i }).querySelectorAll("details")];
    expect(items.map((d) => d.open)).toEqual(items.map((_, i) => i === 4));
  });

  it("has the coach on each hand, but only here", async () => {
    await finish(() => "right");
    expect(screen.getAllByLabelText(/your question for the coach/i).length).toBe(15);
  });

  it("says plainly when every hand was right", async () => {
    await finish(() => "right");
    expect(screen.getByText(/a perfect set/i)).toBeInTheDocument();
  });

  it("offers another set, which deals a fresh one", async () => {
    await finish(() => "right");
    mockDeal.mockResolvedValue({ kind: "ok", value: makeSet("set-2") });
    fireEvent.click(screen.getByRole("button", { name: /play another set/i }));
    expect(await screen.findByText(/hand 1 of 15/i)).toBeInTheDocument();
    expect(mockDeal).toHaveBeenCalledTimes(2);
  });

  it("celebrates a promotion in the same words as the Drill", async () => {
    mockSubmit.mockImplementation(async (_id, answers) => ({
      kind: "ok",
      value: graded(answers, {
        rankBefore: ranked({ tier: "silver", form: 58, counted: 40 }),
        rankAfter: ranked({ tier: "gold", form: 61, counted: 55, next: { tier: "platinum", formNeeded: 75 } }),
      }),
    }));
    await startSet();
    answerAll();
    expect(await screen.findByText("Promoted to Gold!")).toBeInTheDocument();
  });
});

describe("when a set can't be dealt", () => {
  it("explains the daily limit in the server's words", async () => {
    mockDeal.mockResolvedValue({ kind: "error", status: 429, message: "That's the limit of ranked sets for today. Come back tomorrow." });
    open();
    fireEvent.click(await screen.findByRole("button", { name: /start a set/i }));
    expect(await screen.findByText(/come back tomorrow/i)).toBeInTheDocument();
  });

  it("says the server may be waking up when it can't be reached, and retries on request", async () => {
    mockDeal.mockResolvedValueOnce({ kind: "network-error" });
    open();
    fireEvent.click(await screen.findByRole("button", { name: /start a set/i }));
    expect(await screen.findByText(/may be waking up/i)).toBeInTheDocument();
    mockDeal.mockResolvedValue({ kind: "ok", value: makeSet() });
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByText(/hand 1 of 15/i)).toBeInTheDocument();
  });

  it("says so when the server is slow (a cold start) instead of looking frozen", async () => {
    vi.useFakeTimers();
    mockDeal.mockImplementation(() => new Promise(() => {})); // never answers
    open();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(screen.getByRole("button", { name: /start a set/i }));
    expect(screen.getByText(/dealing your set/i)).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100);
    });
    expect(screen.getByText(/waking the server/i)).toBeInTheDocument();
  });

  it("goes back to the sign-in prompt when the server refuses the login", async () => {
    mockDeal.mockResolvedValue({ kind: "signed-out" });
    open();
    fireEvent.click(await screen.findByRole("button", { name: /start a set/i }));
    expect(await screen.findByText(/your sign-in has expired/i)).toBeInTheDocument();
  });
});

describe("leaving ranked", () => {
  it("the back button calls onExit", async () => {
    const { onExit } = open();
    fireEvent.click(await screen.findByRole("button", { name: /back/i }));
    expect(onExit).toHaveBeenCalledTimes(1);
  });
});
