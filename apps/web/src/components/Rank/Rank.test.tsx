import { act, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RankSnapshot, Ratings, Track } from "../../lib/rank";
import type { RankState } from "../../lib/useRank";
import { RankBadge } from "./RankBadge";
import { RankCard, RankChip, SLOW_LOADING_MS } from "./RankCard";
import { RankChange } from "./RankChange";

vi.mock("../../lib/useRank", () => ({ useRank: vi.fn() }));
vi.mock("../../lib/decisionLog", () => ({ flushSync: vi.fn(), localRatings: vi.fn() }));
vi.mock("../../lib/haptics", () => ({ haptic: vi.fn() }));
vi.mock("../../lib/mobileShell", () => ({ useOpenAccountSheet: vi.fn(() => null) }));
import { flushSync, localRatings } from "../../lib/decisionLog";
import { haptic } from "../../lib/haptics";
import { useOpenAccountSheet } from "../../lib/mobileShell";
import { useRank } from "../../lib/useRank";

const snap = (track: Track, over: Partial<RankSnapshot> = {}): RankSnapshot => ({
  track,
  tier: null,
  form: null,
  counted: 0,
  placement: { done: 0, needed: 20 },
  next: null,
  recentForm: [],
  ...over,
});
const placed = { counted: 40, placement: { done: 20, needed: 20 } };
// A Drill rating at Gold (floors 60 / 75): 67.5 is halfway to Platinum. A Ranked rating at Silver (floors 55 / 68): 58 is 10 from Gold.
const drillGold = snap("drill", { tier: "gold", form: 67.5, recentForm: [60, 64, 67.5], ...placed });
const rankedSilver = snap("ranked", { tier: "silver", form: 58, next: { tier: "gold", formNeeded: 68 }, ...placed });
const both = (over: Partial<Ratings> = {}): Ratings => ({ drill: snap("drill"), ranked: snap("ranked"), ...over });

function rank(over: Partial<RankState> = {}) {
  vi.mocked(useRank).mockReturnValue({
    ratings: both(),
    loading: false,
    synced: true,
    reason: null,
    signedIn: true,
    account: "a@b.c",
    ...over,
  });
}
const inRouter = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);
const row = (track: "Ranked" | "Drill") => within(screen.getByRole("group", { name: `${track} rating` }));

beforeEach(() => {
  vi.mocked(flushSync).mockReset();
  vi.mocked(localRatings).mockReset();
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

describe("RankCard: two ratings", () => {
  it("shows Ranked first and the Drill second, each named for what it measures and with its own button", () => {
    rank({ ratings: both({ ranked: rankedSilver, drill: drillGold }) });
    inRouter(<RankCard />);
    const groups = screen.getAllByRole("group").map((g) => g.getAttribute("aria-label"));
    expect(groups).toEqual(["Ranked rating", "Drill rating"]);
    expect(row("Ranked").getByText(/6-max, preflop · graded by the server/i)).toBeInTheDocument();
    expect(row("Drill").getByText(/flop and beyond · against the solver/i)).toBeInTheDocument();
    expect(row("Ranked").getByRole("link", { name: "Play ranked" }).getAttribute("href")).toBe("/train?ranked=1");
    expect(row("Drill").getByRole("link", { name: "Play the Drill" }).getAttribute("href")).toBe("/drill");
    expect(screen.getAllByRole("link").map((l) => l.textContent)).toEqual(["Play ranked", "Play the Drill"]);
  });

  it("gives each rating its own tier, form and distance to its own next floor", () => {
    rank({ ratings: both({ ranked: rankedSilver, drill: drillGold }) });
    inRouter(<RankCard />);
    expect(row("Ranked").getByText("Silver")).toBeInTheDocument();
    expect(row("Ranked").getByText("58% recent accuracy")).toBeInTheDocument();
    expect(row("Ranked").getByText("10 points to Gold")).toBeInTheDocument(); // ranked's Gold floor is 68
    expect(row("Drill").getByText("Gold")).toBeInTheDocument();
    expect(row("Drill").getByText("67.5% recent accuracy")).toBeInTheDocument();
    expect(row("Drill").getByText("7.5 points to Platinum")).toBeInTheDocument(); // the Drill's Platinum floor is 75
    expect(row("Drill").getByRole("progressbar", { name: /progress to platinum/i }).getAttribute("aria-valuenow")).toBe("50");
  });

  it("counts down the hands left in each rating's own words while placing", () => {
    rank({
      ratings: both({
        ranked: snap("ranked", { counted: 5, placement: { done: 5, needed: 20 } }),
        drill: snap("drill", { counted: 12, placement: { done: 12, needed: 20 } }),
      }),
    });
    inRouter(<RankCard />);
    expect(row("Ranked").getByText(/15 more ranked hands and you get a rating/i)).toBeInTheDocument();
    expect(row("Ranked").getByRole("progressbar", { name: /ranked placement/i }).getAttribute("aria-valuenow")).toBe("25");
    expect(row("Drill").getByText(/8 more graded hands and you get a rating/i)).toBeInTheDocument();
    expect(row("Drill").getByRole("progressbar", { name: /drill placement/i }).getAttribute("aria-valuenow")).toBe("60");
  });

  it("asks for 20 hands when nothing has counted yet", () => {
    rank();
    inRouter(<RankCard />);
    expect(row("Ranked").getByText(/play 20 ranked hands/i)).toBeInTheDocument();
    expect(row("Drill").getByText(/play 20 graded hands/i)).toBeInTheDocument();
  });

  it("says plainly when you are at the top", () => {
    rank({ ratings: both({ drill: snap("drill", { tier: "diamond", form: 96, ...placed }) }) });
    inRouter(<RankCard />);
    expect(row("Drill").getByText(/at the top tier/i)).toBeInTheDocument();
  });

  it("holds its place with a skeleton while the account's ratings load, and offers no buttons yet", () => {
    rank({ loading: true });
    inRouter(<RankCard />);
    expect(screen.getByRole("region", { name: /your ratings/i }).getAttribute("aria-busy")).toBe("true");
    expect(screen.queryAllByRole("group")).toHaveLength(0);
    expect(screen.queryByRole("link", { name: /play/i })).not.toBeInTheDocument();
  });

  it("says what each rating is based on, and that practice isn't rated", () => {
    rank();
    inRouter(<RankCard />);
    expect(screen.getByText(/ranked is graded by the server.*practice isn't rated/i)).toBeInTheDocument();
  });
});

describe("RankCard while loading", () => {
  afterEach(() => vi.useRealTimers());

  it("says it is loading, not just shows grey bars", () => {
    rank({ loading: true });
    inRouter(<RankCard />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading your ratings…");
  });

  it("admits it is taking a while after a few seconds, and says the server may be waking up", () => {
    vi.useFakeTimers();
    rank({ loading: true });
    inRouter(<RankCard />);
    act(() => void vi.advanceTimersByTime(SLOW_LOADING_MS - 500));
    expect(screen.getByRole("status")).toHaveTextContent("Loading your ratings…");
    act(() => void vi.advanceTimersByTime(1000));
    expect(screen.getByRole("status")).toHaveTextContent(/still loading.*waking up/i);
  });

  it("stops saying it once the ratings arrive", () => {
    rank({ loading: false });
    inRouter(<RankCard />);
    expect(screen.queryByText(/loading your ratings|still loading/i)).not.toBeInTheDocument();
  });
});

describe("RankCard when Ranked isn't available", () => {
  it("signed out: says ranked needs an account, still shows the Drill rating, and points at the top bar's sign-in", () => {
    vi.mocked(useOpenAccountSheet).mockReturnValue(vi.fn());
    rank({ signedIn: false, account: null, ratings: both({ drill: drillGold }) });
    inRouter(<RankCard />);
    expect(row("Ranked").getByText(/need an account/i)).toBeInTheDocument();
    expect(row("Ranked").queryByText(/recent accuracy/i)).not.toBeInTheDocument(); // no made-up Ranked numbers
    expect(row("Ranked").getByRole("link", { name: "Play ranked" })).toBeInTheDocument(); // the way in is still there
    expect(row("Drill").getByText("Gold")).toBeInTheDocument();
    expect(screen.getByText(/drill rating is saved on this device\. sign in with the account button at the top to keep it everywhere and to play ranked/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /sign in/i })).not.toBeInTheDocument(); // no second Sign in button
  });

  it("signed out on desktop: points at the sidebar", () => {
    rank({ signedIn: false, account: null });
    inRouter(<RankCard />);
    expect(screen.getByText(/sign in from the sidebar/i)).toBeInTheDocument();
  });

  it("offline: the Ranked rating says it needs a connection, and the Drill's is the device's own count", () => {
    rank({ synced: false, reason: "offline", ratings: both({ drill: drillGold }) });
    inRouter(<RankCard />);
    expect(row("Ranked").getByText(/needs a connection to the server/i)).toBeInTheDocument();
    expect(row("Drill").getByText("Gold")).toBeInTheDocument();
    expect(screen.getByText(/offline: showing the drill hands saved on this device/i)).toBeInTheDocument();
  });

  it("when the server refuses the sign-in: says it expired (not 'offline') and where to sign in again", () => {
    vi.mocked(useOpenAccountSheet).mockReturnValue(vi.fn());
    rank({ synced: false, reason: "signed-out" });
    inRouter(<RankCard />);
    expect(screen.getByText(/your sign-in has expired/i)).toBeInTheDocument();
    expect(screen.getByText(/sign in again with the account button at the top/i)).toBeInTheDocument();
    expect(screen.queryByText(/^offline/i)).not.toBeInTheDocument();
    expect(row("Ranked").getByText(/needs a connection/i)).toBeInTheDocument();
  });

  it("when the sign-in expired on desktop: points to the sidebar", () => {
    rank({ synced: false, reason: "signed-out" });
    inRouter(<RankCard />);
    expect(screen.getByText(/sign in again from the sidebar/i)).toBeInTheDocument();
  });
});

describe("RankChip", () => {
  it("shows the Drill rating's tier and form, or its placement progress", () => {
    rank({ ratings: both({ drill: drillGold, ranked: rankedSilver }) });
    const { unmount } = render(<RankChip />);
    expect(screen.getByText(/67\.5%/)).toBeInTheDocument();
    expect(screen.queryByText(/58%/)).not.toBeInTheDocument(); // not the Ranked one
    unmount();
    rank({ ratings: both({ drill: snap("drill", { counted: 7, placement: { done: 7, needed: 20 } }) }) });
    render(<RankChip />);
    expect(screen.getByText(/7 of 20 to place/i)).toBeInTheDocument();
  });
});

describe("RankChange", () => {
  const before = snap("drill", { tier: "silver", form: 52, counted: 30, placement: { done: 20, needed: 20 } });
  const after = (over: Partial<RankSnapshot>) => snap("drill", { counted: 45, placement: { done: 20, needed: 20 }, ...over });

  it("signed out: compares the Drill session against the device's own count, and celebrates a promotion", () => {
    rank({ signedIn: false, account: null });
    vi.mocked(localRatings).mockReturnValue(both({ drill: after({ tier: "gold", form: 61 }) }));
    const { container } = render(<RankChange before={before} />);
    expect(screen.getByRole("region", { name: "Drill rating" })).toBeInTheDocument();
    expect(screen.getByText("Promoted to Gold!")).toBeInTheDocument();
    expect(container.querySelector(".rank-change--celebrate")).not.toBeNull();
    expect(haptic).toHaveBeenCalledWith("best");
    expect(flushSync).not.toHaveBeenCalled();
  });

  it("signed in: uploads what is waiting first, shows a placeholder meanwhile, then the server's Drill rating", async () => {
    rank();
    let finish: (v: { ratings: Ratings; synced: boolean }) => void = () => {};
    vi.mocked(flushSync).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const { container } = render(<RankChange before={before} />);
    expect(flushSync).toHaveBeenCalledWith("a@b.c");
    expect(container.querySelector(".rank-change--loading")).not.toBeNull();
    await act(async () => finish({ ratings: both({ drill: after({ tier: "silver", form: 55 }) }), synced: true }));
    expect(screen.getByText("Silver · 55%")).toBeInTheDocument();
    expect(screen.getByText("Up 3 points. 5 points to Gold.")).toBeInTheDocument();
    expect(haptic).not.toHaveBeenCalled(); // no celebration without a promotion
  });

  it("is calm about a demotion", () => {
    rank({ signedIn: false, account: null });
    vi.mocked(localRatings).mockReturnValue(both({ drill: after({ tier: "bronze", form: 40 }) }));
    const { container } = render(<RankChange before={before} />);
    expect(screen.getByText("Back to Bronze")).toBeInTheDocument();
    expect(container.querySelector(".rank-change--celebrate")).toBeNull();
    expect(haptic).not.toHaveBeenCalled();
  });

  it("with no rating from before the session, says where you stand and claims no movement", () => {
    rank({ signedIn: false, account: null });
    vi.mocked(localRatings).mockReturnValue(both({ drill: drillGold }));
    render(<RankChange before={null} />);
    expect(screen.getByText("Gold · 67.5%")).toBeInTheDocument();
    expect(screen.queryByText(/up \d|down \d|holding steady/i)).not.toBeInTheDocument();
  });

  it("falls back to the device's own count when the upload didn't reach the server", async () => {
    rank();
    vi.mocked(flushSync).mockResolvedValue({
      ratings: both({ drill: snap("drill", { counted: 12, placement: { done: 12, needed: 20 } }) }),
      synced: false,
    });
    render(<RankChange before={snap("drill", { counted: 4, placement: { done: 4, needed: 20 } })} />);
    expect(await screen.findByText("Placement: 12 of 20")).toBeInTheDocument();
  });

  it("for a ranked set, uses the rating it was handed (and says which one it is) without syncing anything", () => {
    rank();
    const rankedBefore = snap("ranked", { counted: 15, placement: { done: 15, needed: 20 } });
    const rankedAfter = snap("ranked", { tier: "silver", form: 57, next: { tier: "gold", formNeeded: 68 }, counted: 30, placement: { done: 20, needed: 20 } });
    render(<RankChange before={rankedBefore} after={rankedAfter} />);
    expect(screen.getByRole("region", { name: "Ranked rating" })).toBeInTheDocument();
    expect(screen.getByText("You placed at Silver!")).toBeInTheDocument();
    expect(flushSync).not.toHaveBeenCalled();
  });
});
