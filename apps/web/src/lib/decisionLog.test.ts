import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchRank, postDecisions, type RankResult } from "./api";
import {
  BATCH,
  MAX_LOGGED,
  localRatings,
  makeDecision,
  pendingCount,
  recordDecision,
  scheduleSync,
  syncDecisions,
} from "./decisionLog";
import { emptyRating, type Ratings } from "./rank";

vi.mock("./api", () => ({ postDecisions: vi.fn(), fetchRank: vi.fn() }));
const mockPost = vi.mocked(postDecisions);
const mockFetch = vi.mocked(fetchRank);

const ACCOUNT = "a@b.c";
const GUEST_KEY = "poker-solver.rank.v1";

const serverRatings: Ratings = {
  drill: {
    track: "drill",
    tier: "gold",
    form: 66.6,
    counted: 77,
    placement: { done: 20, needed: 20 },
    next: { tier: "platinum", formNeeded: 75 },
    recentForm: [65, 66.6],
  },
  ranked: emptyRating("ranked"),
};
const ok: RankResult = { kind: "ok", ratings: serverRatings };

let clock = 1_700_000_000_000;
/** Records n distinct-spot decisions for an account (or the guest log). */
function record(account: string | null, n: number, points = 1) {
  for (let i = 0; i < n; i++) {
    recordDecision(account, makeDecision("drill", `spot-${clock}`, points, (clock += 1000)));
  }
}

beforeEach(() => {
  window.localStorage.clear();
  mockPost.mockReset();
  mockFetch.mockReset();
  mockPost.mockResolvedValue(ok);
  mockFetch.mockResolvedValue(ok);
});
afterEach(() => vi.useRealTimers());

describe("recording", () => {
  it("makes decisions with their own ids", () => {
    const a = makeDecision("drill", "x", 1, 5);
    const b = makeDecision("drill", "x", 1, 5);
    expect(a.id).not.toBe(b.id);
    expect(a).toMatchObject({ source: "drill", spotId: "x", points: 1, at: 5 });
  });

  it("remembers a decision on this device and marks it to upload", () => {
    record(null, 3);
    expect(pendingCount(null)).toBe(3);
    expect(localRatings(null).drill.counted).toBe(3);
  });

  it("ignores the same decision twice", () => {
    const d = makeDecision("drill", "x", 1);
    recordDecision(null, d);
    recordDecision(null, d);
    expect(pendingCount(null)).toBe(1);
  });

  it("keeps guest and account logs apart", () => {
    record(null, 2);
    record(ACCOUNT, 5);
    expect(localRatings(null).drill.counted).toBe(2);
    expect(localRatings(ACCOUNT).drill.counted).toBe(5);
  });

  it("keeps only the latest MAX_LOGGED decisions", () => {
    record(null, MAX_LOGGED + 3);
    expect(localRatings(null).drill.counted).toBe(MAX_LOGGED);
    expect(pendingCount(null)).toBe(MAX_LOGGED);
  }, 30_000); // about 4s on its own (it records the full log one decision at a time), so the default 5s flaked under load

  it("never throws when storage is blocked", () => {
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(() => record(null, 1)).not.toThrow();
    spy.mockRestore();
  });
});

describe("syncDecisions", () => {
  it("claims the guest log for the account, uploads it, and clears the guest copy", async () => {
    record(null, 3);
    const result = await syncDecisions(ACCOUNT);
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockPost.mock.calls[0][0]).toHaveLength(3);
    expect(result).toEqual({ ratings: serverRatings, synced: true });
    expect(pendingCount(ACCOUNT)).toBe(0);
    expect(window.localStorage.getItem(GUEST_KEY)).toBeNull();
    expect(localRatings(ACCOUNT).drill.counted).toBe(3);
  });

  it("uploads in batches of at most 50", async () => {
    record(ACCOUNT, 120);
    await syncDecisions(ACCOUNT);
    expect(mockPost.mock.calls.map((c) => c[0].length)).toEqual([BATCH, BATCH, 20]);
    expect(pendingCount(ACCOUNT)).toBe(0);
  });

  it("with nothing waiting, just asks the server for the rank", async () => {
    const result = await syncDecisions(ACCOUNT);
    expect(mockPost).not.toHaveBeenCalled();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ ratings: serverRatings, synced: true });
  });

  it("when the server is unreachable, keeps everything waiting and returns the device's own rank", async () => {
    mockPost.mockResolvedValue({ kind: "network-error" });
    record(null, 25);
    const result = await syncDecisions(ACCOUNT);
    expect(result.synced).toBe(false);
    expect(result.ratings.drill.counted).toBe(25);
    expect(pendingCount(ACCOUNT)).toBe(25);
    expect(window.localStorage.getItem(GUEST_KEY)).not.toBeNull(); // not cleared until the account holds it
  });

  it("after a partial failure, only the batches that did not get through are still waiting", async () => {
    mockPost.mockResolvedValueOnce(ok).mockResolvedValueOnce({ kind: "error", status: 500 });
    record(ACCOUNT, 120);
    const result = await syncDecisions(ACCOUNT);
    expect(result.synced).toBe(false);
    expect(pendingCount(ACCOUNT)).toBe(70);
    mockPost.mockResolvedValue(ok);
    await syncDecisions(ACCOUNT); // the next sync finishes the job
    expect(pendingCount(ACCOUNT)).toBe(0);
  });

  it("is safe to run twice: nothing is claimed or uploaded a second time", async () => {
    record(null, 4);
    await syncDecisions(ACCOUNT);
    mockPost.mockClear();
    await syncDecisions(ACCOUNT);
    expect(mockPost).not.toHaveBeenCalled();
    expect(localRatings(ACCOUNT).drill.counted).toBe(4);
  });

  it("never throws, even when the api layer rejects or returns nothing", async () => {
    record(ACCOUNT, 2);
    mockPost.mockRejectedValue(new Error("boom"));
    expect((await syncDecisions(ACCOUNT)).synced).toBe(false);
    mockPost.mockResolvedValue(undefined as unknown as RankResult);
    expect((await syncDecisions(ACCOUNT)).synced).toBe(false);
    expect(pendingCount(ACCOUNT)).toBe(2);
  });

  it("does not lose a decision made while an upload is in flight", async () => {
    record(ACCOUNT, 2);
    mockPost.mockImplementation(async () => {
      record(ACCOUNT, 1); // answered during the request
      return ok;
    });
    await syncDecisions(ACCOUNT);
    expect(pendingCount(ACCOUNT)).toBe(1); // just the new one, still to upload
    expect(localRatings(ACCOUNT).drill.counted).toBe(3);
  });
});

describe("localRatings", () => {
  it("gives back the same object until something changes, so a full history isn't re-scored on every render", () => {
    record(null, 5);
    const first = localRatings(null);
    expect(localRatings(null)).toBe(first);
    record(null, 1);
    const second = localRatings(null);
    expect(second).not.toBe(first);
    expect(second.drill.counted).toBe(6);
  });

  it("notices when the stored log is changed from outside (another tab, or a cleared store)", () => {
    record(null, 3);
    expect(localRatings(null).drill.counted).toBe(3);
    window.localStorage.removeItem(GUEST_KEY);
    expect(localRatings(null).drill.counted).toBe(0);
  });

  it("knows only the Drill rating: ranked sets are graded on the server, so none of their decisions are on the device", () => {
    record(null, 25);
    const r = localRatings(null);
    expect(r.drill).toMatchObject({ track: "drill", counted: 25 });
    expect(r.ranked).toMatchObject({ track: "ranked", counted: 0, tier: null });
  });

  it("counts nothing from an old log's practice-table hands", () => {
    for (let i = 0; i < 30; i++) recordDecision(null, makeDecision("table", `t${i}`, 1, 1_700_000_000_000 + i * 1000));
    record(null, 3);
    expect(localRatings(null).drill.counted).toBe(3);
  });

  it("keeps each account's rank separate", () => {
    record(null, 2);
    record(ACCOUNT, 4);
    expect(localRatings(null).drill.counted).toBe(2);
    expect(localRatings(ACCOUNT).drill.counted).toBe(4);
  });
});

describe("why a sync did not reach the server", () => {
  it("says the connection failed for a network error or a server error", async () => {
    record(ACCOUNT, 1);
    mockPost.mockResolvedValue({ kind: "network-error" });
    expect(await syncDecisions(ACCOUNT)).toMatchObject({ synced: false, reason: "offline" });
    mockPost.mockResolvedValue({ kind: "error", status: 500 });
    expect(await syncDecisions(ACCOUNT)).toMatchObject({ synced: false, reason: "offline" });
  });

  it("says the sign-in was refused when the server answers 401, on an upload or a plain check", async () => {
    record(ACCOUNT, 1);
    mockPost.mockResolvedValue({ kind: "signed-out" });
    expect(await syncDecisions(ACCOUNT)).toMatchObject({ synced: false, reason: "signed-out" });
    window.localStorage.clear();
    mockFetch.mockResolvedValue({ kind: "signed-out" });
    expect(await syncDecisions(ACCOUNT)).toMatchObject({ synced: false, reason: "signed-out" });
  });

  it("keeps what is waiting, so signing in again uploads it", async () => {
    record(ACCOUNT, 3);
    mockPost.mockResolvedValue({ kind: "signed-out" });
    await syncDecisions(ACCOUNT);
    expect(pendingCount(ACCOUNT)).toBe(3);
  });
});

describe("syncing one at a time", () => {
  it("does not upload the same waiting decisions twice when several syncs are asked for at once", async () => {
    record(ACCOUNT, 15);
    const [a, b, c] = await Promise.all([syncDecisions(ACCOUNT), syncDecisions(ACCOUNT), syncDecisions(ACCOUNT)]);
    const uploaded = mockPost.mock.calls.flatMap((call) => call[0].map((d) => d.id));
    expect(uploaded).toHaveLength(15);
    expect(new Set(uploaded).size).toBe(15); // every decision went up exactly once
    expect(a.synced && b.synced && c.synced).toBe(true);
  });

  it("answers extra asks during one run with a single follow-up, which carries what was recorded meanwhile", async () => {
    record(ACCOUNT, 2);
    let release: (r: RankResult) => void = () => {};
    mockPost.mockImplementationOnce(() => new Promise<RankResult>((resolve) => (release = resolve)));
    const first = syncDecisions(ACCOUNT);
    await Promise.resolve();
    record(ACCOUNT, 1); // answered while the first upload is in flight
    const second = syncDecisions(ACCOUNT);
    const third = syncDecisions(ACCOUNT);
    expect(third).toBe(second); // one shared follow-up, not two
    release(ok);
    await Promise.all([first, second, third]);
    expect(mockPost.mock.calls.map((call) => call[0].length)).toEqual([2, 1]);
    expect(pendingCount(ACCOUNT)).toBe(0);
  });

  it("runs again afterwards (a finished sync doesn't block the next one)", async () => {
    record(ACCOUNT, 1);
    await syncDecisions(ACCOUNT);
    record(ACCOUNT, 1);
    await syncDecisions(ACCOUNT);
    expect(mockPost).toHaveBeenCalledTimes(2);
  });
});

describe("scheduleSync", () => {
  it("turns a burst of answers into one upload", async () => {
    vi.useFakeTimers();
    record(ACCOUNT, 3);
    scheduleSync(ACCOUNT);
    scheduleSync(ACCOUNT);
    scheduleSync(ACCOUNT);
    expect(mockPost).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1600);
    expect(mockPost).toHaveBeenCalledTimes(1);
  });
});
