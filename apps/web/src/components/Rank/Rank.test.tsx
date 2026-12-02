import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RankSnapshot } from "../../lib/rank";
import type { RankState } from "../../lib/useRank";
import { RankBadge } from "./RankBadge";
import { RankCard, RankChip } from "./RankCard";
import { RankChange } from "./RankChange";

vi.mock("../../lib/useRank", () => ({ useRank: vi.fn() }));
vi.mock("../../lib/decisionLog", () => ({ flushSync: vi.fn(), localRank: vi.fn() }));
vi.mock("../../lib/haptics", () => ({ haptic: vi.fn() }));
vi.mock("../../lib/mobileShell", () => ({ useOpenAccountSheet: vi.fn(() => null) }));
import { flushSync, localRank } from "../../lib/decisionLog";
import { haptic } from "../../lib/haptics";
import { useOpenAccountSheet } from "../../lib/mobileShell";
import { useRank } from "../../lib/useRank";

const snap = (over: Partial<RankSnapshot> = {}): RankSnapshot => ({
  tier: null,
  form: null,
  counted: 0,
  placement: { done: 0, needed: 20 },
  next: null,
  recentForm: [],
  ...over,
});
const gold = snap({ tier: "gold", form: 67.5, counted: 40, placement: { done: 20, needed: 20 }, recentForm: [60, 64, 67.5] });

function rank(over: Partial<RankState> = {}) {
  vi.mocked(useRank).mockReturnValue({ snapshot: snap(), loading: false, synced: true, reason: null, signedIn: false, account: null, ...over });
}
const inRouter = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

beforeEach(() => {
  vi.mocked(flushSync).mockReset();
  vi.mocked(localRank).mockReset();
  vi.mocked(haptic).mockReset();
  vi.mocked(useOpenAccountSheet).mockReturnValue(null);
});

describe("RankBadge", () => {
  it("names its tier for screen readers, with one pip per step up the ladder", () => {
    const { container, rerender } = render(<RankBadge tier="bronze" />);
    expect(screen.getByRole("img", { name: "Bronze rank" })).toBeInTheDocument();
    expect(container.querySelectorAll(".rank-badge__pip")).toHaveLength(1);
    rerender(<RankBadge tier="diamond" />);
    expect(screen.getByRole("img", { name: "Diamond rank" })).toBeInTheDocument();
    expect(container.querySelectorAll(".rank-badge__pip")).toHaveLength(5);
  });

  it("is an empty, labelled shield while placing", () => {
    const { container } = render(<RankBadge tier={null} />);
    expect(screen.getByRole("img", { name: "Unranked" })).toBeInTheDocument();
    expect(container.querySelectorAll(".rank-badge__pip")).toHaveLength(0);
  });
});

describe("RankCard", () => {
  it("asks you to play 20 hands before you have a rank, with the way in", () => {
    rank({ snapshot: snap() });
    inRouter(<RankCard />);
    expect(screen.getByText("Find your level")).toBeInTheDocument();
    expect(screen.getByText(/play 20 graded hands/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /play the drill/i }).getAttribute("href")).toBe("/drill");
    expect(screen.getByRole("progressbar", { name: /placement/i }).getAttribute("aria-valuenow")).toBe("0");
  });

  it("counts down the hands left while placing", () => {
    rank({ snapshot: snap({ counted: 12, placement: { done: 12, needed: 20 } }) });
    inRouter(<RankCard />);
    expect(screen.getByText(/8 more graded hands/i)).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: /placement/i }).getAttribute("aria-valuenow")).toBe("60");
  });

  it("offers Play ranked first, then the Drill, so Ranked is where you look for it", () => {
    rank({ snapshot: gold });
    inRouter(<RankCard />);
    const links = screen.getAllByRole("link").map((l) => [l.textContent, l.getAttribute("href")]);
    expect(links).toEqual([
      ["Play ranked", "/train?ranked=1"],
      ["Play the Drill", "/drill"],
    ]);
  });

  it("shows your tier, form and the way to the next one", () => {
    rank({ snapshot: gold });
    inRouter(<RankCard />);
    expect(screen.getByText("Gold")).toBeInTheDocument();
    expect(screen.getByText("67.5% recent accuracy")).toBeInTheDocument();
    expect(screen.getByText("7.5 points to Platinum")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: /progress to platinum/i }).getAttribute("aria-valuenow")).toBe("50");
  });

  it("says plainly when you are at the top", () => {
    rank({ snapshot: snap({ tier: "diamond", form: 96, counted: 80, placement: { done: 20, needed: 20 } }) });
    inRouter(<RankCard />);
    expect(screen.getByText(/at the top tier/i)).toBeInTheDocument();
  });

  it("holds its place with a skeleton while the account's rank loads, and offers no play button yet", () => {
    rank({ loading: true, signedIn: true, account: "a@b.c" });
    inRouter(<RankCard />);
    expect(screen.getByRole("region", { name: /your rank/i }).getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByText("Find your level")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /play the drill/i })).not.toBeInTheDocument();
  });

  it("tells a signed-out phone player it's saved on this device, pointing at the top bar's sign-in", () => {
    vi.mocked(useOpenAccountSheet).mockReturnValue(vi.fn());
    rank({ snapshot: gold, signedIn: false });
    inRouter(<RankCard />);
    expect(screen.getByText(/saved on this device\. sign in with the account button at the top/i)).toBeInTheDocument();
    // No second Sign in button next to the top bar's (docs/rank-mvp.md's known limit).
    expect(screen.queryByRole("button", { name: /sign in/i })).not.toBeInTheDocument();
  });

  it("on desktop, where sign-in lives in the sidebar, points there instead of showing a dead link", () => {
    rank({ snapshot: gold, signedIn: false }); // useOpenAccountSheet() is null here
    inRouter(<RankCard />);
    expect(screen.getByText(/sign in from the sidebar/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign in" })).not.toBeInTheDocument();
  });

  it("is honest when signed in but offline, and about what the rating is based on", () => {
    rank({ snapshot: gold, signedIn: true, synced: false, reason: "offline", account: "a@b.c" });
    inRouter(<RankCard />);
    expect(screen.getByText(/offline: showing the hands saved on this device/i)).toBeInTheDocument();
    expect(screen.getByText(/practice-table hands count half/i)).toBeInTheDocument();
    expect(screen.queryByText(/saved on this device\. sign in/i)).not.toBeInTheDocument();
  });
});

describe("RankCard when the server refuses the sign-in", () => {
  it("says the sign-in expired (not 'offline') and points at the top bar to sign in again", () => {
    vi.mocked(useOpenAccountSheet).mockReturnValue(vi.fn());
    rank({ snapshot: gold, signedIn: true, synced: false, reason: "signed-out", account: "a@b.c" });
    inRouter(<RankCard />);
    expect(screen.getByText(/your sign-in has expired/i)).toBeInTheDocument();
    expect(screen.getByText(/sign in again with the account button at the top/i)).toBeInTheDocument();
    expect(screen.queryByText(/^offline/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /sign in/i })).not.toBeInTheDocument();
  });

  it("points to the sidebar on desktop", () => {
    rank({ snapshot: gold, signedIn: true, synced: false, reason: "signed-out", account: "a@b.c" });
    inRouter(<RankCard />);
    expect(screen.getByText(/sign in again from the sidebar/i)).toBeInTheDocument();
  });
});

describe("RankChip", () => {
  it("shows tier and form, or placement progress", () => {
    rank({ snapshot: gold });
    const { unmount } = render(<RankChip />);
    expect(screen.getByText(/67\.5%/)).toBeInTheDocument();
    unmount();
    rank({ snapshot: snap({ counted: 7, placement: { done: 7, needed: 20 } }) });
    render(<RankChip />);
    expect(screen.getByText(/7 of 20 to place/i)).toBeInTheDocument();
  });
});

describe("RankChange", () => {
  const before = snap({ tier: "silver", form: 52, counted: 30, placement: { done: 20, needed: 20 } });

  it("signed out: compares the session against the device's own count, and celebrates a promotion", () => {
    rank({ account: null });
    vi.mocked(localRank).mockReturnValue(snap({ tier: "gold", form: 61, counted: 45, placement: { done: 20, needed: 20 } }));
    const { container } = render(<RankChange before={before} />);
    expect(screen.getByText("Promoted to Gold!")).toBeInTheDocument();
    expect(container.querySelector(".rank-change--celebrate")).not.toBeNull();
    expect(haptic).toHaveBeenCalledWith("best");
    expect(flushSync).not.toHaveBeenCalled();
  });

  it("signed in: uploads what is waiting first, shows a placeholder meanwhile, then the server's rank", async () => {
    rank({ signedIn: true, account: "a@b.c" });
    let finish: (v: { snapshot: RankSnapshot; synced: boolean }) => void = () => {};
    vi.mocked(flushSync).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const { container } = render(<RankChange before={before} />);
    expect(flushSync).toHaveBeenCalledWith("a@b.c");
    expect(container.querySelector(".rank-change--loading")).not.toBeNull();
    await act(async () => finish({ snapshot: snap({ tier: "silver", form: 55, counted: 45, placement: { done: 20, needed: 20 } }), synced: true }));
    expect(screen.getByText("Silver · 55%")).toBeInTheDocument();
    expect(screen.getByText("Up 3 points. 5 points to Gold.")).toBeInTheDocument();
    expect(haptic).not.toHaveBeenCalled(); // no celebration without a promotion
  });

  it("is calm about a demotion", () => {
    rank({ account: null });
    vi.mocked(localRank).mockReturnValue(snap({ tier: "bronze", form: 40, counted: 45, placement: { done: 20, needed: 20 } }));
    const { container } = render(<RankChange before={before} />);
    expect(screen.getByText("Back to Bronze")).toBeInTheDocument();
    expect(container.querySelector(".rank-change--celebrate")).toBeNull();
    expect(haptic).not.toHaveBeenCalled();
  });

  it("with no rank from before the session, says where you stand and claims no movement", () => {
    rank({ account: null });
    vi.mocked(localRank).mockReturnValue(gold);
    render(<RankChange before={null} />);
    expect(screen.getByText("Gold · 67.5%")).toBeInTheDocument();
    expect(screen.queryByText(/up \d|down \d|holding steady/i)).not.toBeInTheDocument();
  });

  it("falls back to the device's own count when the upload didn't reach the server", async () => {
    rank({ signedIn: true, account: "a@b.c" });
    vi.mocked(flushSync).mockResolvedValue({ snapshot: snap({ counted: 12, placement: { done: 12, needed: 20 } }), synced: false });
    render(<RankChange before={snap({ counted: 4, placement: { done: 4, needed: 20 } })} />);
    expect(await screen.findByText("Placement: 12 of 20")).toBeInTheDocument();
  });
});
