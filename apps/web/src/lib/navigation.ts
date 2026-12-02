/**
 * The app's five destinations (docs/desktop-redesign.md §3, docs/coach.md §7
 * and §9), in nav order. Train is first and is where the app opens (docs/rank-mvp.md §5): learn,
 * practice and rank are the product, and Solve and the rest are the tools behind them. Both the phone tab bar and the desktop sidebar
 * render from this list.
 */
export const NAV_ITEMS = [
  { id: "train", to: "/train", label: "Train", subtitle: "Lessons, the Drill and your rank" },
  { id: "solve", to: "/solve", label: "Solve", subtitle: "Best play after the flop" },
  { id: "coach", to: "/coach", label: "Coach", subtitle: "Ask about a spot" },
  { id: "ranges", to: "/ranges", label: "Ranges", subtitle: "Which hands to play preflop" },
  { id: "library", to: "/library", label: "Library", subtitle: "Saved spots and chats" },
] as const;

export type NavId = (typeof NAV_ITEMS)[number]["id"];

/** The page header for a path. A conversation (/coach/:id) shares /coach's. */
export function pageHeaderFor(pathname: string) {
  const path = pathname.replace(/\/+$/, "") || "/";
  return PAGE_HEADERS[path.startsWith("/coach/") ? "/coach" : path];
}

/** The desktop page header's title and one-line description, by route.
 * `workspace` pages lay themselves out edge to edge (rail + canvas); the
 * rest still sit in the padded phone-width column. `ownHeader` pages render
 * the header themselves, to put their own actions in it. */
export const PAGE_HEADERS: Record<
  string,
  { title: string; description: string; workspace?: boolean; ownHeader?: boolean }
> = {
  "/solve": {
    title: "Solve",
    description: "Set up a hand, then let the solver find the best mix of plays for whoever is to act.",
    workspace: true,
    ownHeader: true,
  },
  "/train": {
    title: "Train",
    description: "Learn the basics, practice with the Drill, and watch your rank climb.",
  },
  "/ranges": {
    title: "Ranges",
    description:
      "Standard preflop charts: which hands to play from each seat. Edit one and save it as your own.",
    workspace: true,
  },
  "/coach": {
    title: "Coach",
    description:
      "Describe a spot in your own words. The solver works out the play, and the Coach explains it.",
    workspace: true,
    ownHeader: true,
  },
  "/library": {
    title: "Library",
    description: "Spots you've saved and your Coach conversations. Only you can see them.",
    workspace: true,
    ownHeader: true,
  },
};
