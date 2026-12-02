import { renderHook, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { postDecisions, fetchRank, type RankResult } from "./api";
import { useAuth } from "./auth";
import { pendingCount } from "./decisionLog";
import { useRecordDecision } from "./useRecordDecision";

vi.mock("./api", () => ({ postDecisions: vi.fn(), fetchRank: vi.fn() }));
vi.mock("./auth", () => ({ useAuth: vi.fn() }));
const mockPost = vi.mocked(postDecisions);
const mockAuth = vi.mocked(useAuth);

const ok: RankResult = {
  kind: "ok",
  ratings: {
    drill: { track: "drill", tier: null, form: null, counted: 1, placement: { done: 1, needed: 20 }, next: null, recentForm: [] },
    ranked: { track: "ranked", tier: null, form: null, counted: 0, placement: { done: 0, needed: 20 }, next: null, recentForm: [] },
  },
};

beforeEach(() => {
  localStorage.clear();
  mockPost.mockReset();
  mockPost.mockResolvedValue(ok);
  vi.mocked(fetchRank).mockResolvedValue(ok);
});
afterEach(() => vi.useRealTimers());

describe("useRecordDecision", () => {
  it("signed out: keeps the decision on this device and uploads nothing", async () => {
    vi.useFakeTimers();
    mockAuth.mockReturnValue({ status: "signed-out", email: null });
    const { result } = renderHook(() => useRecordDecision());
    act(() => result.current("drill", "spot-1", 1));
    await vi.advanceTimersByTimeAsync(3000);
    expect(pendingCount(null)).toBe(1);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it("signed in: records to the account and uploads a moment later", async () => {
    vi.useFakeTimers();
    mockAuth.mockReturnValue({ status: "signed-in", email: "a@b.c" });
    const { result } = renderHook(() => useRecordDecision());
    act(() => {
      result.current("drill", "spot-1", 1);
      result.current("drill", "spot-2", 0);
    });
    expect(pendingCount("a@b.c")).toBe(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockPost.mock.calls[0][0]).toHaveLength(2);
    expect(pendingCount("a@b.c")).toBe(0);
  });
});
