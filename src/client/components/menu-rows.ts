import type { MenuAction } from "./RowMenu";

/**
 * An item's groups, in the order its menu shows them, and the play verbs' order; a menu's own groups (a list's, a
 * setting's) follow in the order it gives them, as do the groups of other menus.
 */
const itemGroups = ["play", "keep", "go", "share", "list"];
const playVerbs = ["Play", "Resume", "Play all", "From start", "Play next", "Queue", "Queue all"];

/** The menu's rows by group, Play on… last among the play verbs, with a separator wherever the group changes. */
export function arranged(actions: MenuAction[]) {
  const rank = (action: MenuAction) => {
    const group = itemGroups.indexOf(action.group ?? "");
    const verb = action.playOn
      ? playVerbs.length
      : playVerbs.indexOf(action.label.replace(/ \(.*\)$/, ""));
    return (group < 0 ? itemGroups.length : group) * 100 + (action.group === "play" ? verb + 1 : 0);
  };
  return actions
    .map((action, index) => ({ action, index }))
    .sort((a, b) => rank(a.action) - rank(b.action) || a.index - b.index)
    .map(({ action }, index, all) => ({
      action,
      separated: index > 0 && all[index - 1]!.action.group !== action.group,
    }));
}

// Past nine rows a menu is hard to read and to walk with a remote: these go first, in turn, then the last rows before
// the list's own (docs/design.md "Menus"), which say what this place does with the item and are never cut.
export const menuRows = 9;
const trims: ((action: MenuAction, rows: MenuAction[]) => boolean)[] = [
  (action) => action.label === "Open in browser",
  (action, rows) =>
    rows.filter((row) => row.group === "go" && row.label.startsWith("Go to "))[1] === action,
  (action, rows) => action.label === "Queue" && rows.some((row) => row.label === "Play next"),
];
export function trimmed(actions: MenuAction[]) {
  let rows = actions;
  for (const trim of trims)
    if (rows.length > menuRows) rows = rows.filter((action) => !trim(action, rows));
  if (rows.length <= menuRows) return rows;
  const list = rows.filter((action) => action.group === "list");
  const kept = new Set([
    ...arranged(rows.filter((action) => action.group !== "list"))
      .slice(0, Math.max(0, menuRows - list.length))
      .map(({ action }) => action),
    ...list,
  ]);
  return rows.filter((action) => kept.has(action));
}
