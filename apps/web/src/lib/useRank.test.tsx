import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchRank, postDecisions, type RankResult } from "./api";
import { useAuth } from "./auth";
import { makeDecision, recordDecision } from "./decisionLog";
import type { Ratings } from "./rank";
import { useRank } from "./useRank";

vi.mock("./api", () => ({ postDecisions: vi.fn(), fetchRank: vi.fn() }));
vi.mock("./auth", () => ({ useAuth: vi.fn() }));
const mockAuth = vi.mocked(useAuth);

const server: Ratings = {
  drill: {
    track: "drill",
    tier: "gold",
    form: 66,
    counted: 88,
    placement: { done: 20, needed: 20 },
    next: { tier: "platinum", formNeeded: 75 },
    recentForm: [64, 66],
  },
  ranked: {
    track: "ranked",
    tier: "silver",
    form: 58,
    counted: 45,
    placement: { done: 20, needed: 20 },
    next: { tier: "gold", formNeeded: 68 },
    recentForm: [57, 58],
  },
};
const ok: RankResult = { kind: "ok", ratings: server };

beforeEach(() => {
  localStorage.clear();
  vi.mocked(postDecisions).mockReset().mockResolvedValue(ok);
  vi.mocked(fetchRank).mockReset().mockResolvedValue(ok);
});

describe("useRank", () => {
  it("signed out: counts the Drill rating from this device, updates the moment a decision is recorded, and has no Ranked rating", () => {
    mockAuth.mockReturnValue({ status: "signed-out", email: null });
    const { result } = renderHook(() => useRank());
    expect(result.current).toMatchObject({ loading: false, signedIn: false, synced: true, reason: null });
    expect(result.current.ratings.drill.counted).toBe(0);
    act(() => recordDecision(null, makeDecision("drill", "spot-1", 1)));
    expect(result.current.ratings.drill.counted).toBe(1);
    expect(result.current.ratings.ranked).toMatchObject({ track: "ranked", counted: 0, tier: null }); // ranked needs an account
    expect(fetchRank).not.toHaveBeenCalled();
  });

  it("signed in: loads while the account's ratings are fetched, then shows both from the server", async () => {
    mockAuth.mockReturnValue({ status: "signed-in", email: "a@b.c" });
    const { result } = renderHook(() => useRank());
    expect(result.current.loading).toBe(true); // a placeholder, not a guess from an empty device
    await act(async () => {});
    expect(result.current).toMatchObject({ loading: false, synced: true, signedIn: true, account: "a@b.c" });
    expect(result.current.ratings).toEqual(server);
  });

  it("signed in but offline: the Drill rating falls back to the device's count, and it says it isn't synced", async () => {
    mockAuth.mockReturnValue({ status: "signed-in", email: "a@b.c" });
    vi.mocked(fetchRank).mockResolvedValue({ kind: "network-error" });
    recordDecision("a@b.c", makeDecision("drill", "spot-1", 1));
    vi.mocked(postDecisions).mockResolvedValue({ kind: "network-error" });
    const { result } = renderHook(() => useRank());
    await act(async () => {});
    expect(result.current).toMatchObject({ loading: false, synced: false, reason: "offline" });
    expect(result.current.ratings.drill.counted).toBe(1);
  });

  it("signed in with a sign-in the server refuses: keeps the device's count and says why", async () => {
    mockAuth.mockReturnValue({ status: "signed-in", email: "a@b.c" });
    vi.mocked(fetchRank).mockResolvedValue({ kind: "signed-out" });
    const { result } = renderHook(() => useRank());
    await act(async () => {});
    expect(result.current).toMatchObject({ loading: false, synced: false, reason: "signed-out" });
  });
});
