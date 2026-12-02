import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RANK_TIMEOUT_MS, fetchRank, postDecisions } from "./api";
import { getAccessToken } from "./auth";
import type { RankDecision } from "./rank";

// Same setup as api.test.ts: CapacitorHttp is the network boundary, and authHeaders() reads the token.
vi.mock("./auth", () => ({ getAccessToken: vi.fn() }));
const requestMock = vi.fn();
vi.mock("@capacitor/core", () => ({
  CapacitorHttp: { request: (...args: unknown[]) => requestMock(...args) },
}));

const wire = {
  track: "drill",
  tier: "silver",
  form: 52.5,
  counted: 31,
  placement: { done: 20, needed: 20 },
  next: { tier: "gold", form_needed: 60 },
  recent_form: [50, 52.5],
};

const decision: RankDecision = { id: "11111111-1111-4111-8111-111111111111", source: "drill", spotId: "AcKd9h-x-JcTs", points: 0.5, at: 1234 };

beforeEach(() => {
  requestMock.mockReset();
  vi.mocked(getAccessToken).mockResolvedValue("tok");
});

describe("postDecisions", () => {
  it("sends snake_case decisions with the verdict their points mean, and the sign-in token", async () => {
    requestMock.mockResolvedValue({ status: 200, data: wire });
    await postDecisions([decision, { ...decision, id: "2", points: 1 }, { ...decision, id: "3", points: 0 }]);
    const call = requestMock.mock.calls[0][0];
    expect(call.method).toBe("POST");
    expect(call.url).toMatch(/\/rank\/decisions$/);
    expect(call.headers.Authorization).toBe("Bearer tok");
    expect(call.data.decisions.map((d: { verdict: string }) => d.verdict)).toEqual(["good", "best", "miss"]);
    expect(call.data.decisions[0]).toEqual({
      id: decision.id,
      source: "drill",
      spot_id: "AcKd9h-x-JcTs",
      verdict: "good",
      points: 0.5,
      at: 1234,
    });
  });

  const drillShape = {
    track: "drill",
    tier: "silver",
    form: 52.5,
    counted: 31,
    placement: { done: 20, needed: 20 },
    next: { tier: "gold", formNeeded: 60 },
    recentForm: [50, 52.5],
  };
  const rankedWire = { track: "ranked", tier: null, form: null, counted: 4, placement: { done: 4, needed: 20 }, next: null, recent_form: [] };

  it("returns both ratings in the app's own shape from the server's `tracks`", async () => {
    requestMock.mockResolvedValue({ status: 200, data: { ...wire, tracks: { drill: wire, ranked: rankedWire } } });
    expect(await postDecisions([decision])).toEqual({
      kind: "ok",
      ratings: {
        drill: drillShape,
        ranked: { track: "ranked", tier: null, form: null, counted: 4, placement: { done: 4, needed: 20 }, next: null, recentForm: [] },
      },
    });
  });

  it("still reads an older server's single flat rank, as the Drill rating, with an empty Ranked one", async () => {
    requestMock.mockResolvedValue({ status: 200, data: { ...wire, track: undefined } });
    const res = await postDecisions([decision]);
    expect(res).toMatchObject({ kind: "ok", ratings: { drill: { track: "drill", tier: "silver", counted: 31 }, ranked: { track: "ranked", tier: null, counted: 0 } } });
  });

  it("accepts a rating that is still placing", async () => {
    const placing = { ...rankedWire, track: "drill" };
    requestMock.mockResolvedValue({ status: 200, data: { ...placing, tracks: { drill: placing, ranked: rankedWire } } });
    const res = await postDecisions([decision]);
    expect(res).toMatchObject({ kind: "ok", ratings: { drill: { tier: null, form: null, next: null } } });
  });

  it("says signed-out on a 401, error with the status on a 4xx/5xx, and network-error when it can't connect", async () => {
    requestMock.mockResolvedValue({ status: 401, data: {} });
    expect(await postDecisions([decision])).toEqual({ kind: "signed-out" });
    requestMock.mockResolvedValue({ status: 422, data: {} });
    expect(await postDecisions([decision])).toEqual({ kind: "error", status: 422 });
    requestMock.mockRejectedValue(new Error("offline"));
    expect(await postDecisions([decision])).toEqual({ kind: "network-error" });
  });

  it("treats a reply that isn't a rank as an error instead of trusting it", async () => {
    const rankedOk = { ...wire, track: "ranked" };
    const broken = [
      {},
      { ...wire, tier: "mythic" },
      { ...wire, counted: "many" },
      { tracks: { drill: wire } }, // no ranked rating
      { tracks: { drill: { ...wire, tier: "mythic" }, ranked: rankedOk } },
      { tracks: { drill: wire, ranked: { ...rankedOk, track: "casual" } } },
      "oops",
      null,
    ];
    for (const data of broken) {
      requestMock.mockResolvedValue({ status: 200, data });
      expect((await postDecisions([decision])).kind).toBe("error");
    }
  });
});

describe("fetchRank", () => {
  it("asks GET /rank and parses a JSON string body too", async () => {
    requestMock.mockResolvedValue({ status: 200, data: JSON.stringify(wire) });
    const res = await fetchRank();
    expect(requestMock.mock.calls[0][0]).toMatchObject({ method: "GET" });
    expect(requestMock.mock.calls[0][0].url).toMatch(/\/rank$/);
    expect(res.kind).toBe("ok");
  });
});

describe("a server that never answers", () => {
  afterEach(() => vi.useRealTimers());

  it("is reported as no connection after the time limit, instead of waiting forever", async () => {
    vi.useFakeTimers();
    requestMock.mockReturnValue(new Promise(() => {})); // the server (or a wrong address) never replies
    const pending = fetchRank();
    await vi.advanceTimersByTimeAsync(RANK_TIMEOUT_MS - 1000);
    let settled = false;
    void pending.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false); // still waiting a second before the limit: a cold server gets its time
    await vi.advanceTimersByTimeAsync(1500);
    expect(await pending).toEqual({ kind: "network-error" });
  });

  it("gives postDecisions the same limit", async () => {
    vi.useFakeTimers();
    requestMock.mockReturnValue(new Promise(() => {}));
    const pending = postDecisions([decision]);
    await vi.advanceTimersByTimeAsync(RANK_TIMEOUT_MS + 100);
    expect(await pending).toEqual({ kind: "network-error" });
  });

  it("leaves no timer running after a prompt answer", async () => {
    vi.useFakeTimers();
    requestMock.mockResolvedValue({ status: 200, data: { ...wire, tracks: { drill: wire, ranked: { ...wire, track: "ranked" } } } });
    expect((await fetchRank()).kind).toBe("ok");
    expect(vi.getTimerCount()).toBe(0);
    requestMock.mockRejectedValue(new Error("offline"));
    expect((await fetchRank()).kind).toBe("network-error");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("also asks the native layer for its own timeouts", async () => {
    requestMock.mockResolvedValue({ status: 401, data: {} });
    await fetchRank();
    expect(requestMock.mock.calls[0][0]).toMatchObject({ connectTimeout: 15_000, readTimeout: RANK_TIMEOUT_MS });
  });
});
