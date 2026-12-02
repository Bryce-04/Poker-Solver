// The desktop sidebar's "New to poker strategy?" card. It goes away once
// clicked, and comes back at the next real sign-in (a first sign-in, or
// signing out and back in) so a fresh account is pointed at the first lesson
// again. A page reload with a session already in place is not a sign-in.

import { useEffect, useRef, useSyncExternalStore } from "react";
import { useAuth, type AuthState } from "./auth";

const KEY = "sidebar.guideDismissed";

const listeners = new Set<() => void>();

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

function write(dismissed: boolean): void {
  try {
    if (dismissed) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch {
    // Without storage the card just stays; it is a pointer, not a setting.
  }
  listeners.forEach((l) => l());
}

export function dismissGuide(): void {
  write(true);
}

export function resetGuide(): void {
  write(false);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether the guide card is showing. */
export function useGuideVisible(): boolean {
  return !useSyncExternalStore(subscribe, read, () => false);
}

/** True for a move from signed out to signed in: the sign-ins that bring the card back. */
export function isSignIn(previous: AuthState["status"] | undefined, next: AuthState["status"]): boolean {
  return previous === "signed-out" && next === "signed-in";
}

/**
 * Brings the card back on each real sign-in. Mounted once at the app root
 * (not in the sidebar, which only exists on desktop), so a sign-in at any
 * width counts. Loading -> signed-in is a restored session, so it doesn't.
 */
export function useResetGuideOnSignIn(): void {
  const { status } = useAuth();
  const previous = useRef<AuthState["status"] | undefined>(undefined);
  useEffect(() => {
    if (isSignIn(previous.current, status)) resetGuide();
    previous.current = status;
  }, [status]);
}
