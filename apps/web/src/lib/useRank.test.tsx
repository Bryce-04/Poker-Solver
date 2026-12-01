import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchRank, postDecisions, type RankResult } from "./api";
import { useAuth } from "./auth";
import { makeDecision, recordDecision } from "./decisionLog";
import type { RankSnapshot } from "./rank";
import { useRank } from "./useRank";

vi.mock("./api", () => ({ postDecisions: vi.fn(), fetchRank: vi.fn() }));
vi.mock("./auth", () => ({ useAuth: vi.fn() }));
const mockAuth = vi.mocked(useAuth);

const server: RankSnapshot = {
  tier: "gold",
  form: 66,
  counted: 88,
  placement: { done: 20, needed: 20 },
  next: { tier: "platinum", formNeeded: 75 },
  recentForm: [64, 66],
};
const ok: RankResult = { kind: "ok", snapshot: server };

beforeEach(() => {
  localStorage.clear();
  vi.mocked(postDecisions).mockReset().mockResolvedValue(ok);
  vi.mocked(fetchRank).mockReset().mockResolvedValue(ok);
});

describe("useRank", () => {
  it("signed out: counts from this device and updates the moment a decision is recorded", () => {
    mockAuth.mockReturnValue({ status: "signed-out", email: null });
    const { result } = renderHook(() => useRank());
    expect(result.current).toMatchObject({ loading: false, signedIn: false, synced: true, reason: null });
    expect(result.current.snapshot.counted).toBe(0);
    act(() => recordDecision(null, makeDecision("drill", "spot-1", 1)));
    expect(result.current.snapshot.counted).toBe(1);
    expect(fetchRank).not.toHaveBeenCalled();
  });

  it("signed in: loads while the account's rank is fetched, then shows the server's rank", async () => {
    mockAuth.mockReturnValue({ status: "signed-in", email: "a@b.c" });
    const { result } = renderHook(() => useRank());
    expect(result.current.loading).toBe(true); // a placeholder, not a guess from an empty device
    await act(async () => {});
    expect(result.current).toMatchObject({ loading: false, synced: true, signedIn: true, account: "a@b.c" });
    expect(result.current.snapshot).toEqual(server);
  });

  it("signed in but offline: falls back to the device's own count and says it isn't synced", async () => {
    mockAuth.mockReturnValue({ status: "signed-in", email: "a@b.c" });
    vi.mocked(fetchRank).mockResolvedValue({ kind: "network-error" });
    recordDecision("a@b.c", makeDecision("drill", "spot-1", 1));
    vi.mocked(postDecisions).mockResolvedValue({ kind: "network-error" });
    const { result } = renderHook(() => useRank());
    await act(async () => {});
    expect(result.current).toMatchObject({ loading: false, synced: false, reason: "offline" });
    expect(result.current.snapshot.counted).toBe(1);
  });

  it("signed in with a sign-in the server refuses: keeps the device's count and says why", async () => {
    mockAuth.mockReturnValue({ status: "signed-in", email: "a@b.c" });
    vi.mocked(fetchRank).mockResolvedValue({ kind: "signed-out" });
    const { result } = renderHook(() => useRank());
    await act(async () => {});
    expect(result.current).toMatchObject({ loading: false, synced: false, reason: "signed-out" });
  });
});
