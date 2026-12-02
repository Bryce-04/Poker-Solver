import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RANK_TIMEOUT_MS, dealRankedSet, fetchRankedRating, getRankedSet, listRankedSets, submitRankedSet } from "./api";
import { getAccessToken } from "./auth";

vi.mock("./auth", () => ({ getAccessToken: vi.fn() }));
const requestMock = vi.fn();
vi.mock("@capacitor/core", () => ({
  CapacitorHttp: { request: (...args: unknown[]) => requestMock(...args) },
}));

const snap = (over: Record<string, unknown> = {}) => ({
  track: "ranked",
  tier: "silver",
  form: 52.5,
  counted: 31,
  placement: { done: 20, needed: 20 },
  next: { tier: "gold", form_needed: 60 },
  recent_form: [50, 52.5],
  ...over,
});
const wireSet = {
  id: "set-1",
  spots: [
    { kind: "open", hero: "UTG", opponent: null, hand: "KJo" },
    { kind: "vs-open", hero: "BB", opponent: "BTN", hand: "A5s" },
  ],
  clock: { per_spot_ms: 15000, bank_ms: 30000 },
  dealt_at: 1000,
  expires_at: 1800000,
};
const wireSubmit = {
  results: [
    { spot: 0, action: "fold", correct: true, best: "fold" },
    { spot: 1, action: null, correct: false, best: "call" },
  ],
  correct: 1,
  total: 2,
  ranked_before: snap({ tier: null, form: null, counted: 0, next: null, recent_form: [] }),
  ranked_after: snap({ counted: 2 }),
};

beforeEach(() => {
  requestMock.mockReset();
  vi.mocked(getAccessToken).mockResolvedValue("tok");
});

describe("dealRankedSet", () => {
  it("POSTs with the sign-in token and returns the set in the app's shape", async () => {
    requestMock.mockResolvedValue({ status: 200, data: wireSet });
    const res = await dealRankedSet();
    const call = requestMock.mock.calls[0][0];
    expect(call).toMatchObject({ method: "POST" });
    expect(call.url).toMatch(/\/ranked\/sets$/);
    expect(call.headers.Authorization).toBe("Bearer tok");
    expect(res).toEqual({
      kind: "ok",
      value: {
        id: "set-1",
        spots: wireSet.spots,
        clock: { perSpotMs: 15000, bankMs: 30000 },
        dealtAt: 1000,
        expiresAt: 1800000,
      },
    });
  });

  it("carries the open set's id on a 409 so the app can resume it", async () => {
    requestMock.mockResolvedValue({ status: 409, data: { detail: { message: "You have a set in progress.", active_set_id: "abc" } } });
    expect(await dealRankedSet()).toEqual({ kind: "error", status: 409, message: "You have a set in progress.", activeSetId: "abc" });
  });

  it("passes the server's own words for a string detail (the daily limit)", async () => {
    requestMock.mockResolvedValue({ status: 429, data: { detail: "That's the limit of ranked sets for today." } });
    expect(await dealRankedSet()).toEqual({ kind: "error", status: 429, message: "That's the limit of ranked sets for today." });
  });

  it("says signed-out on a 401 and network-error when it can't connect", async () => {
    requestMock.mockResolvedValue({ status: 401, data: {} });
    expect(await dealRankedSet()).toEqual({ kind: "signed-out" });
    requestMock.mockRejectedValue(new Error("offline"));
    expect(await dealRankedSet()).toEqual({ kind: "network-error" });
  });

  it("refuses a set that isn't the shape it expects, instead of playing it", async () => {
    const broken = [
      {},
      { ...wireSet, spots: [] },
      { ...wireSet, spots: [{ ...wireSet.spots[0], kind: "vs-5bet" }] },
      { ...wireSet, spots: [{ ...wireSet.spots[0], hand: "ZZ" }] },
      { ...wireSet, spots: [{ ...wireSet.spots[0], hero: "MP" }] },
      { ...wireSet, clock: undefined },
      { ...wireSet, dealt_at: "yesterday" },
      "oops",
    ];
    for (const data of broken) {
      requestMock.mockResolvedValue({ status: 200, data });
      expect((await dealRankedSet()).kind).toBe("error");
    }
  });
});

describe("getRankedSet", () => {
  it("GETs the set by id and shows a 410 as an error the app can read", async () => {
    requestMock.mockResolvedValue({ status: 200, data: wireSet });
    expect((await getRankedSet("set 1")).kind).toBe("ok");
    expect(requestMock.mock.calls[0][0].url).toMatch(/\/ranked\/sets\/set%201$/);
    requestMock.mockResolvedValue({ status: 410, data: { detail: "That set is over." } });
    expect(await getRankedSet("x")).toEqual({ kind: "error", status: 410, message: "That set is over." });
  });
});

describe("submitRankedSet", () => {
  it("sends the answers (a timeout as null) and returns the graded result with the Ranked rating before and after", async () => {
    requestMock.mockResolvedValue({ status: 200, data: wireSubmit });
    const answers = [
      { spot: 0, action: "fold", ms: 1200 },
      { spot: 1, action: null, ms: 15000 },
    ];
    const res = await submitRankedSet("set-1", answers);
    const call = requestMock.mock.calls[0][0];
    expect(call.url).toMatch(/\/ranked\/sets\/set-1\/submit$/);
    expect(call.data).toEqual({ answers });
    expect(res.kind).toBe("ok");
    if (res.kind !== "ok") return;
    expect(res.value.results[1]).toEqual({ spot: 1, action: null, correct: false, best: "call" });
    expect(res.value.correct).toBe(1);
    expect("rankBefore" in res.value || "rankAfter" in res.value).toBe(false); // there is no blended rank any more
    expect(res.value.rankedBefore.tier).toBeNull();
    expect(res.value.rankedAfter.counted).toBe(2);
  });

  it("surfaces the server's reason for a refusal", async () => {
    requestMock.mockResolvedValue({ status: 409, data: { detail: "That set was already submitted." } });
    expect(await submitRankedSet("set-1", [])).toEqual({ kind: "error", status: 409, message: "That set was already submitted." });
  });

  it("refuses a result that isn't the shape it expects", async () => {
    for (const data of [{}, { ...wireSubmit, results: [{ spot: 0 }] }, { ...wireSubmit, ranked_after: { tier: "mythic" } }]) {
      requestMock.mockResolvedValue({ status: 200, data });
      expect((await submitRankedSet("set-1", [])).kind).toBe("error");
    }
  });
});

describe("fetchRankedRating and listRankedSets", () => {
  it("reads the ranked rating and today's count", async () => {
    requestMock.mockResolvedValue({ status: 200, data: { ranked: snap(), sets_today: 3, max_sets_per_day: 10 } });
    const res = await fetchRankedRating();
    expect(res).toMatchObject({ kind: "ok", value: { setsToday: 3, maxSetsPerDay: 10, ranked: { tier: "silver" } } });
  });

  it("reads the history, newest first, with an unfinished set having no score", async () => {
    requestMock.mockResolvedValue({
      status: 200,
      data: [
        { id: "b", dealt_at: 2000, status: "active", correct: null, total: 15 },
        { id: "a", dealt_at: 1000, status: "submitted", correct: 12, total: 15 },
      ],
    });
    expect(await listRankedSets()).toEqual({
      kind: "ok",
      value: [
        { id: "b", dealtAt: 2000, status: "active", correct: null, total: 15 },
        { id: "a", dealtAt: 1000, status: "submitted", correct: 12, total: 15 },
      ],
    });
  });

  it("refuses a malformed history", async () => {
    requestMock.mockResolvedValue({ status: 200, data: [{ id: "a", dealt_at: 1, status: "weird", correct: null, total: 15 }] });
    expect((await listRankedSets()).kind).toBe("error");
  });
});

describe("a server that never answers", () => {
  afterEach(() => vi.useRealTimers());

  it("is reported as no connection after the time limit for every ranked call", async () => {
    vi.useFakeTimers();
    requestMock.mockReturnValue(new Promise(() => {}));
    const calls = [dealRankedSet(), getRankedSet("x"), submitRankedSet("x", []), fetchRankedRating(), listRankedSets()];
    await vi.advanceTimersByTimeAsync(RANK_TIMEOUT_MS + 100);
    for (const result of await Promise.all(calls)) expect(result).toEqual({ kind: "network-error" });
  });

  it("leaves no timer running after a prompt answer", async () => {
    vi.useFakeTimers();
    requestMock.mockResolvedValue({ status: 410, data: { detail: "That set is over." } });
    expect((await getRankedSet("x")).kind).toBe("error");
    expect(vi.getTimerCount()).toBe(0);
  });
});
