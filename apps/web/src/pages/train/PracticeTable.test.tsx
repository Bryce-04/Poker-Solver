import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PracticeTable } from "./PracticeTable";
import { TrainPage } from "../TrainPage";
import { MATCHUP_IDS, dealFlop, loadLibrary } from "../../lib/flopLibrary";
import { actionLabel, applyAction, dealHand, mulberry32, type PracticeFilter } from "../../lib/practiceTable";
import { askCoach, fetchProgress, fetchRank, postDecisions, putProgress } from "../../lib/api";
import { localRank, pendingCount } from "../../lib/decisionLog";
import { useAuth } from "../../lib/auth";

vi.mock("../../lib/api", () => ({
  askCoach: vi.fn(),
  fetchProgress: vi.fn(),
  putProgress: vi.fn(),
  fetchRank: vi.fn(),
  postDecisions: vi.fn(),
}));
vi.mock("../../lib/auth", () => ({ useAuth: vi.fn() }));
const mockAsk = vi.mocked(askCoach);
const mockFetchProgress = vi.mocked(fetchProgress);
const mockPutProgress = vi.mocked(putProgress);
const mockUseAuth = vi.mocked(useAuth);

beforeEach(() => {
  window.localStorage.clear();
  mockAsk.mockReset();
  // The Train hub syncs lesson progress when someone is signed in; give it a server that has none,
  // so it never runs against an unset mock (which crashed in the background after a test ended).
  mockFetchProgress.mockReset();
  mockFetchProgress.mockResolvedValue({ kind: "ok", lessons: {} });
  mockPutProgress.mockReset();
  mockPutProgress.mockResolvedValue({ kind: "saved", stored: { done: true, correct: 0, total: 0, at: 0 } });
  // Playing the table records each decision for the rank and, signed in, uploads it; give those an answer too.
  vi.mocked(fetchRank).mockResolvedValue({ kind: "network-error" });
  vi.mocked(postDecisions).mockResolvedValue({ kind: "network-error" });
  mockUseAuth.mockReset();
  mockUseAuth.mockReturnValue({ status: "signed-in", email: "a@b.c" });
});

const SEED = 4242;

function renderTable(filter: PracticeFilter = "all", onFilter = vi.fn(), onExit = vi.fn()) {
  render(<PracticeTable filter={filter} onFilter={onFilter} onExit={onExit} seed={SEED} />);
  return { onFilter, onExit };
}

/** The first hand this seed deals, worked out the way the component does. */
const firstHand = (filter: PracticeFilter = "all") => dealHand(mulberry32(SEED), filter);

describe("the table", () => {
  it("shows six seats with you marked, the pot, your two cards and the choices", () => {
    renderTable();
    const { node } = firstHand();
    const table = screen.getByRole("group", { name: /the table/i });
    for (const seat of ["UTG", "HJ", "CO", "BTN", "SB", "BB"]) {
      expect(within(table).getByLabelText(new RegExp(`^${seat}(, you)?`))).toBeInTheDocument();
    }
    expect(within(table).getByLabelText(new RegExp(`^${node.seat}, you`))).toBeInTheDocument();
    expect(within(table).getByLabelText(/^pot$/i)).toBeInTheDocument();
    expect(within(screen.getByLabelText(/your hand/i)).getAllByRole("img")).toHaveLength(2);
    for (const action of node.options) {
      expect(screen.getByRole("button", { name: actionLabel(node, action) })).toBeInTheDocument();
    }
  });

  it("puts the blinds and anything the bots raised on the table", () => {
    renderTable();
    const { node } = firstHand();
    const table = screen.getByRole("group", { name: /the table/i });
    const total = Object.values(node.table.bets).reduce((a, b) => a + b, 0);
    expect(within(table).getByLabelText(/^pot$/i)).toHaveTextContent(`${Number.isInteger(total) ? total : total.toFixed(1)}bb`);
  });
});

describe("answering", () => {
  it("a right answer says so, counts it, and offers the next hand", async () => {
    const user = userEvent.setup();
    renderTable();
    const { node } = firstHand();
    await user.click(screen.getByRole("button", { name: actionLabel(node, node.correct) }));
    expect(screen.getByText(/^right\.$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/session score/i)).toHaveTextContent("1 of 1 right");
    expect(screen.getByText(/approximate reference ranges/i)).toBeInTheDocument();
    // The choices are gone until the next hand.
    expect(screen.queryByRole("button", { name: /^fold$/i })).not.toBeInTheDocument();
  });

  it("a wrong answer shows what the chart says and why", async () => {
    const user = userEvent.setup();
    renderTable();
    const { node } = firstHand();
    const wrong = node.options.find((a) => a !== node.correct)!;
    await user.click(screen.getByRole("button", { name: actionLabel(node, wrong) }));
    expect(screen.getByText(/not quite/i)).toBeInTheDocument();
    expect(screen.getByText(/the chart says/i).parentElement).toHaveTextContent(actionLabel(node, node.correct));
    expect(screen.getByLabelText(/session score/i)).toHaveTextContent("0 of 1 right");
  });

  it("deals a new hand and keeps the session score", async () => {
    const user = userEvent.setup();
    renderTable();
    const { node } = firstHand();
    await user.click(screen.getByRole("button", { name: actionLabel(node, node.correct) }));
    if (screen.queryByRole("button", { name: /^next hand$/i })) {
      await user.click(screen.getByRole("button", { name: /^next hand$/i }));
    } else {
      await user.click(screen.getByRole("button", { name: /^continue/i })); // a 3-bet or 4-bet to face
    }
    expect(screen.queryByText(/^right\.$/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/session score/i)).toHaveTextContent("1 of 1 right");
  });

  it("offers the coach after an answer, with the hand as the chart sees it", async () => {
    mockAsk.mockResolvedValue({ kind: "answer", data: { answer: "Because of position.", source: "ai", reason: null } });
    const user = userEvent.setup();
    renderTable();
    const { node } = firstHand();
    await user.click(screen.getByRole("button", { name: actionLabel(node, node.correct) }));
    await user.click(screen.getByRole("button", { name: /explain this in simpler words/i }));
    expect(await screen.findByText("Because of position.")).toBeInTheDocument();
    const context = mockAsk.mock.calls[0][1];
    expect(context.lesson_title).toBe("Practice table (preflop)");
    expect(context.correct).toBe(actionLabel(node, node.correct));
    expect(context.explanation).toBe(node.explanation);
    expect(context.hand).toHaveLength(2);
    expect(context.board).toEqual([]);
  });
});

describe("filters and leaving", () => {
  it("switching what to practice deals that kind of hand and tells the page", async () => {
    const user = userEvent.setup();
    const { onFilter } = renderTable("all");
    await user.click(screen.getByRole("button", { name: /^defending$/i }));
    expect(onFilter).toHaveBeenCalledWith("defend");
    expect(screen.getByText(/raised to 2.5bb and everyone else folded/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^opening$/i }));
    expect(screen.getByText(/(everyone has folded to you|so you act first)\. Open or fold\?/i)).toBeInTheDocument();
  });

  it("goes back", async () => {
    const user = userEvent.setup();
    const { onExit } = renderTable();
    await user.click(screen.getByRole("button", { name: /← back/i }));
    expect(onExit).toHaveBeenCalled();
  });
});

describe("from the Train tab", () => {
  function renderTrain(path: string) {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <TrainPage />
      </MemoryRouter>,
    );
  }

  it("the hub offers the table, and Back returns to the hub", async () => {
    const user = userEvent.setup();
    renderTrain("/train");
    await user.click(screen.getByRole("button", { name: /6-max practice table/i }));
    expect(screen.getByRole("group", { name: /the table/i })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /← back/i }));
    expect(screen.getByRole("heading", { name: /^lessons$/i })).toBeInTheDocument();
  });

  it("opens straight into a drill from the URL", () => {
    renderTrain("/train?practice=defend");
    expect(screen.getByRole("button", { name: /^defending$/i })).toHaveAttribute("aria-pressed", "true");
  });

  it("ignores a practice value it doesn't know", () => {
    renderTrain("/train?practice=nonsense");
    expect(screen.getByRole("heading", { name: /^lessons$/i })).toBeInTheDocument();
  });

  it("the opening-hands lesson ends with a way into the table for that skill, and the others don't", async () => {
    const user = userEvent.setup();
    const { unmount } = renderTrain("/train?lesson=opening-hands");
    await user.click(screen.getByRole("button", { name: /^next$/i })); // reading card
    // Answer all ten hands (fold is right or wrong, it doesn't matter here).
    for (let i = 0; i < 10; i++) {
      const buttons = screen.getAllByRole("button", { name: /^(fold|raise to 2.5bb)$/i });
      await user.click(buttons[0]);
      const next = screen.queryByRole("button", { name: /^next$/i }) ?? screen.getByRole("button", { name: /^finish$/i });
      await user.click(next);
      // The reading card between the two sets of hands.
      const readNext = screen.queryByRole("heading", { name: /later seats open wider/i });
      if (readNext) await user.click(screen.getByRole("button", { name: /^next$/i }));
    }
    await user.click(await screen.findByRole("button", { name: /practice this at the table/i }));
    expect(screen.getByRole("button", { name: /^opening$/i })).toHaveAttribute("aria-pressed", "true");
    unmount();

    renderTrain("/train?lesson=positions");
    for (let i = 0; i < 3; i++) await user.click(screen.getByRole("button", { name: /^next$/i }));
    for (let i = 0; i < 3; i++) {
      await user.click(screen.getAllByRole("button", { name: /.+/ }).find((b) => b.classList.contains("train__choice"))!);
      await user.click(screen.queryByRole("button", { name: /^next$/i }) ?? screen.getByRole("button", { name: /^finish$/i }));
    }
    expect(screen.queryByRole("button", { name: /practice this at the table/i })).not.toBeInTheDocument();
  });
});

describe("the rank", () => {
  const GUEST_KEY = "poker-solver.rank.v1";

  it("records every decision you make as a table decision: right is 1 point, wrong is 0", () => {
    mockUseAuth.mockReturnValue({ status: "signed-out", email: null });
    renderTable("open");
    expect(pendingCount(null)).toBe(0);
    fireEvent.click(document.querySelector(".train__choice") as HTMLElement);
    const [d] = JSON.parse(window.localStorage.getItem(GUEST_KEY) as string).decisions;
    expect(d.source).toBe("table");
    expect([0, 1]).toContain(d.points); // the table has no middle grade
    expect(d.spotId).toMatch(/^[A-Za-z0-9_.:|/-]{1,64}$/); // what the server accepts
    expect(pendingCount(null)).toBe(1);
    expect(localRank(null).counted).toBe(1);
  });

  it("records nothing until you choose, and a second tap on the old button can't record again", () => {
    mockUseAuth.mockReturnValue({ status: "signed-out", email: null });
    renderTable("open");
    expect(window.localStorage.getItem(GUEST_KEY)).toBeNull();
    const choice = document.querySelector(".train__choice") as HTMLElement;
    fireEvent.click(choice);
    fireEvent.click(choice); // the choices were replaced by feedback
    expect(pendingCount(null)).toBe(1);
  });

  it("signed in, records to the account instead of the guest log", () => {
    renderTable("open"); // signed in as a@b.c
    fireEvent.click(document.querySelector(".train__choice") as HTMLElement);
    expect(pendingCount("a@b.c")).toBe(1);
    expect(window.localStorage.getItem(GUEST_KEY)).toBeNull();
  });
});

describe("the flop", () => {
  const GUEST_KEY = "poker-solver.rank.v1";
  // Each matchup's solved flops are a ~1 MB file loaded on demand. Load them before the tests so a slow machine (CI)
  // is not racing the import against a findBy timeout.
  beforeAll(async () => {
    await Promise.all(MATCHUP_IDS.map(loadLibrary));
  }, 60_000);
  const FLOP_WAIT = { timeout: 10_000 };
  const decisions = () => JSON.parse(window.localStorage.getItem(GUEST_KEY) as string).decisions;

  /** A seed whose first "Defending" hand is a call that goes to a flop the library has solved. */
  function seedThatReachesAFlop() {
    for (let seed = 1; seed < 5000; seed++) {
      const { deal, node } = dealHand(mulberry32(seed), "defend");
      if (node.correct === "call" && applyAction(deal, node, "call").flop) return { seed, deal, node };
    }
    throw new Error("no seed reaches a flop");
  }

  it("after a preflop call it offers the flop, then deals a solved decision for the same two cards", async () => {
    const user = userEvent.setup();
    const { seed, deal, node } = seedThatReachesAFlop();
    render(<PracticeTable filter="defend" onFilter={vi.fn()} onExit={vi.fn()} seed={seed} />);
    await user.click(screen.getByRole("button", { name: actionLabel(node, "call") }));
    expect(screen.getByRole("button", { name: /skip to the next hand/i })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: /continue: see the flop/i }, FLOP_WAIT));
    const board = await screen.findByLabelText(/^the flop$/i, undefined, FLOP_WAIT);
    expect(within(board).getAllByRole("img")).toHaveLength(3);
    const mine = within(screen.getByLabelText(/your hand/i)).getAllByRole("img");
    expect(mine).toHaveLength(2);
    // Your own two cards carry over from the preflop deal, exactly.
    const SUIT = { s: "spades", h: "hearts", d: "diamonds", c: "clubs" } as Record<string, string>;
    const named = (c: string) => `${c[0] === "T" ? "10" : c[0]} of ${SUIT[c[1]]}`;
    expect(mine.map((c) => c.getAttribute("aria-label"))).toEqual(deal.hands[node.seat].map(named));
  });

  it("grading a flop decision records a Drill decision at full weight, with a spot id the server accepts", async () => {
    mockUseAuth.mockReturnValue({ status: "signed-out", email: null });
    const user = userEvent.setup();
    const { seed, node } = seedThatReachesAFlop();
    render(<PracticeTable filter="defend" onFilter={vi.fn()} onExit={vi.fn()} seed={seed} />);
    await user.click(screen.getByRole("button", { name: actionLabel(node, "call") }));
    await user.click(await screen.findByRole("button", { name: /continue: see the flop/i }, FLOP_WAIT));
    await screen.findByLabelText(/^the flop$/i, undefined, FLOP_WAIT);
    expect(pendingCount(null)).toBe(1); // the preflop answer only
    await user.click(document.querySelector(".train__choice") as HTMLElement);
    expect(screen.getByLabelText(/what the solver does with this hand/i)).toBeInTheDocument();
    const [pre, flop] = decisions();
    expect(pre.source).toBe("table");
    expect(flop.source).toBe("drill");
    expect([0, 0.5, 1]).toContain(flop.points);
    expect(flop.spotId).toMatch(/^flop:[A-Za-z0-9_.:|/-]{1,59}$/);
    expect(screen.getByLabelText(/session score/i)).toHaveTextContent(/of 2 right/);
  });

  it("the Flops mode skips the preflop and deals a solved flop decision straight away", async () => {
    mockUseAuth.mockReturnValue({ status: "signed-out", email: null });
    const user = userEvent.setup();
    renderTable("flop");
    expect(screen.queryByLabelText(/the table/i)).not.toBeInTheDocument();
    await screen.findByLabelText(/^the flop$/i, undefined, FLOP_WAIT);
    expect(screen.getByText(/on the flop/i)).toBeInTheDocument();
    await user.click(document.querySelector(".train__choice") as HTMLElement);
    expect(decisions()).toHaveLength(1);
    expect(decisions()[0]).toMatchObject({ source: "drill" });
    await user.click(screen.getByRole("button", { name: /next hand/i }));
    await screen.findByLabelText(/^the flop$/i, undefined, FLOP_WAIT); // another flop, not a preflop table
    expect(screen.getByLabelText(/session score/i)).toHaveTextContent(/of 1 right/);
  });

  it("calling with a hand the solver's range does not hold says there is no solved flop, instead of dealing a new hand", async () => {
    const user = userEvent.setup();
    let found: { seed: number; node: ReturnType<typeof dealHand>["node"] } | null = null;
    for (let seed = 1; seed < 3000 && !found; seed++) {
      const { deal, node } = dealHand(mulberry32(seed), "defend");
      if (node.correct !== "fold") continue;
      const out = applyAction(deal, node, "call");
      if (!out.flop) continue;
      const lib = await loadLibrary(out.flop.matchup);
      if (!dealFlop(lib, out.flop, mulberry32(1))) found = { seed, node };
    }
    expect(found, "a seed where a wrong call has no solved flop").not.toBeNull();
    render(<PracticeTable filter="defend" onFilter={vi.fn()} onExit={vi.fn()} seed={found!.seed} />);
    await user.click(screen.getByRole("button", { name: actionLabel(found!.node, "call") }));
    expect(await screen.findByText(/there is no solved flop for/i, undefined, FLOP_WAIT)).toHaveTextContent(found!.node.hand);
    expect(screen.queryByRole("button", { name: /continue: see the flop/i })).not.toBeInTheDocument();
    expect(screen.getByText(/not quite/i)).toBeInTheDocument(); // still on this hand's feedback, not a new hand
    expect(screen.getByRole("button", { name: /^next hand$/i })).toBeInTheDocument();
  }, 60_000);

  it("a right answer that goes to a flop always has one, so Continue always works", async () => {
    // Over many deals: every correct call or raise that reaches a library pot finds a solved flop for the hand.
    let checked = 0;
    for (let seed = 1; seed < 400; seed++) {
      for (const filter of ["defend", "open"] as const) {
        const { deal, node } = dealHand(mulberry32(seed), filter);
        if (node.correct === "fold") continue;
        const out = applyAction(deal, node, node.correct);
        if (!out.flop) continue;
        const lib = await loadLibrary(out.flop.matchup);
        expect(dealFlop(lib, out.flop, mulberry32(seed)), `${node.kind} ${node.seat} ${node.hand}`).not.toBeNull();
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(50);
  }, 60_000);

  it("a hand that checks through the flop goes on to a solved turn for the same two cards", async () => {
    // Which hands check through depends on the bot's own strategy (drawn from the seed), so try seeds until one does.
    const user = userEvent.setup();
    let reached = false;
    for (let seed = 1; seed < 400 && !reached; seed++) {
      const { deal, node } = dealHand(mulberry32(seed), "defend");
      if (node.correct !== "call" || !applyAction(deal, node, "call").flop) continue;
      const { unmount } = render(<PracticeTable filter="defend" onFilter={vi.fn()} onExit={vi.fn()} seed={seed} />);
      await user.click(screen.getByRole("button", { name: actionLabel(node, "call") }));
      await user.click(await screen.findByRole("button", { name: /continue: see the flop/i }, FLOP_WAIT));
      await screen.findByLabelText(/^the flop$/i, undefined, FLOP_WAIT);
      const check = screen.queryByRole("button", { name: /^check$/i });
      if (check && !screen.queryByText(/^the .+ bets/i)) {
        await user.click(check);
        const next = screen.queryByRole("button", { name: /continue: the next card/i });
        if (next) {
          const flopCards = within(screen.getByLabelText(/^the flop$/i)).getAllByRole("img").map((c) => c.getAttribute("aria-label"));
          const hole = within(screen.getByLabelText(/your hand/i)).getAllByRole("img").map((c) => c.getAttribute("aria-label"));
          await user.click(next);
          const turn = await screen.findByLabelText(/^the turn$/i, undefined, FLOP_WAIT);
          const cards = within(turn).getAllByRole("img").map((c) => c.getAttribute("aria-label"));
          expect(cards).toHaveLength(4);
          expect(cards.slice(0, 3)).toEqual(flopCards);
          expect(within(screen.getByLabelText(/your hand/i)).getAllByRole("img").map((c) => c.getAttribute("aria-label"))).toEqual(hole);
          expect(screen.getByText(/the flop was checked through/i)).toBeInTheDocument();
          reached = true;
        }
      }
      unmount();
    }
    expect(reached).toBe(true);
  }, 60_000);

  it("a hand that keeps checking or calling can go flop, turn, river, and the river is the last street", async () => {
    const user = userEvent.setup();
    const names = (el: HTMLElement) => within(el).getAllByRole("img").map((c) => c.getAttribute("aria-label"));
    let reached = false;
    for (let seed = 1; seed < 300 && !reached; seed++) {
      const { unmount } = render(<PracticeTable filter="flop" onFilter={vi.fn()} onExit={vi.fn()} seed={seed} />);
      let street = await screen.findByLabelText(/^the (flop|turn|river)$/i, undefined, FLOP_WAIT);
      const hole = names(screen.getByLabelText(/your hand/i));
      for (let step = 0; step < 3; step++) {
        const play = screen.queryByRole("button", { name: /^check$/i }) ?? screen.queryByRole("button", { name: /^call/i });
        if (!play) break;
        await user.click(play);
        const next = screen.queryByRole("button", { name: /continue: the next card/i });
        if (!next) break;
        await user.click(next);
        street = await screen.findByLabelText(/^the (flop|turn|river)$/i, undefined, FLOP_WAIT);
        expect(names(screen.getByLabelText(/your hand/i))).toEqual(hole); // the same two cards all the way
        if (/river/i.test(street.getAttribute("aria-label") ?? "")) {
          expect(names(street)).toHaveLength(5);
          await user.click(screen.queryByRole("button", { name: /^check$/i }) ?? (screen.getByRole("button", { name: /^call/i }) as HTMLElement));
          expect(screen.queryByRole("button", { name: /continue: the next card/i })).not.toBeInTheDocument();
          expect(screen.getByRole("button", { name: /next hand/i })).toBeInTheDocument();
          reached = true;
          break;
        }
      }
      unmount();
    }
    expect(reached).toBe(true);
  }, 180_000);

  it("offers a Flops chip, and switching to it tells the page", async () => {
    const user = userEvent.setup();
    const { onFilter } = renderTable("all");
    await user.click(screen.getByRole("button", { name: /^flops$/i }));
    expect(onFilter).toHaveBeenCalledWith("flop");
  });
});
