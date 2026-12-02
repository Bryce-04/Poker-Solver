import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthState } from "./auth";
import { isSignIn, useResetGuideOnSignIn } from "./guideCard";
import { Sidebar } from "../components/Sidebar/Sidebar";

// A controllable auth state, so a test can walk through sign-in and sign-out.
let auth: AuthState = { status: "loading", email: null };
vi.mock("./auth", () => ({
  useAuth: () => auth,
  getAccessToken: vi.fn().mockResolvedValue(null),
}));

function Harness() {
  useResetGuideOnSignIn();
  return (
    <MemoryRouter>
      <Sidebar />
    </MemoryRouter>
  );
}

const card = () => screen.queryByRole("link", { name: /new to poker strategy/i });

describe("isSignIn", () => {
  it("is only a move from signed out to signed in", () => {
    expect(isSignIn("signed-out", "signed-in")).toBe(true);
    expect(isSignIn("loading", "signed-in")).toBe(false); // a restored session
    expect(isSignIn(undefined, "signed-in")).toBe(false);
    expect(isSignIn("signed-in", "signed-in")).toBe(false);
    expect(isSignIn("signed-in", "signed-out")).toBe(false);
  });
});

describe("the sidebar's guide card", () => {
  beforeEach(() => {
    localStorage.clear();
    auth = { status: "loading", email: null };
  });

  function setAuth(next: AuthState, rerender: (ui: React.ReactElement) => void) {
    auth = next;
    act(() => rerender(<Harness />));
  }

  it("goes away when clicked, and stays away after a reload", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Harness />);
    await user.click(card()!);
    expect(card()).not.toBeInTheDocument();
    unmount();
    render(<Harness />);
    expect(card()).not.toBeInTheDocument();
  });

  it("comes back at a first sign-in", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Harness />);
    setAuth({ status: "signed-out", email: null }, rerender);
    await user.click(card()!);
    expect(card()).not.toBeInTheDocument();
    setAuth({ status: "signed-in", email: "a@b.c" }, rerender);
    expect(card()).toBeInTheDocument();
  });

  it("comes back after signing out and back in, not on a restored session", async () => {
    const user = userEvent.setup();
    // A reload with a session already in place: loading -> signed in.
    const { rerender } = render(<Harness />);
    setAuth({ status: "signed-in", email: "a@b.c" }, rerender);
    await user.click(card()!);
    setAuth({ status: "signed-in", email: "a@b.c" }, rerender);
    expect(card()).not.toBeInTheDocument();

    setAuth({ status: "signed-out", email: null }, rerender);
    expect(card()).not.toBeInTheDocument();
    setAuth({ status: "signed-in", email: "a@b.c" }, rerender);
    expect(card()).toBeInTheDocument();
  });
});
