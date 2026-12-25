// The control: an ordinary saved command, kept as plain data and run by a small function.
// No service, no state. Each run takes a list and returns a new list and what it did.

export type Section = { id: number; label: string; items: string[] };
export type List = Section[];

// move "book the room" from "inbox" to "today"
export type TextCommand = { name: "move"; item: string; from: string; to: string };

// move item of section 1 at place 2 to section 2
export type IdCommand = {
  name: "move-by-id";
  fromSection: number;
  place: number;
  toSection: number;
};

export type Result = { did: "moved" | "nothing to do" | "refused"; why: string; list: List };

const copy = (list: List): List => list.map((s) => ({ ...s, items: [...s.items] }));

// The rules of the plain text command, one sentence each:
// - A label that is there twice: refuse, because the command does not say which one.
// - A label that is not there (renamed or removed): refuse and name the label.
// - The item already last in the target and not in the source: nothing to do.
// - The item missing from the source otherwise: refuse and name the item.
// - The item in the source more than once: refuse, because the command does not say which one.
export function runText(cmd: TextCommand, list: List): Result {
  const same = (why: string, did: Result["did"] = "refused"): Result => ({ did, why, list });
  const find = (label: string): Section | string => {
    const hits = list.filter((s) => s.label === label);
    if (hits.length === 0) return `no section is labeled "${label}"`;
    if (hits.length > 1) return `${hits.length} sections are labeled "${label}"`;
    return hits[0]!;
  };
  const from = find(cmd.from);
  if (typeof from === "string") return same(from);
  const to = find(cmd.to);
  if (typeof to === "string") return same(to);
  const places: number[] = from.items.flatMap((text, i) => (text === cmd.item ? [i] : []));
  if (places.length === 0) {
    if (to.items.at(-1) === cmd.item)
      return same(`"${cmd.item}" is already last in "${cmd.to}"`, "nothing to do");
    return same(`"${cmd.item}" is not in "${cmd.from}"`);
  }
  if (places.length > 1) return same(`"${cmd.item}" is in "${cmd.from}" ${places.length} times`);
  const next = copy(list);
  next.find((s) => s.id === from.id)!.items.splice(places[0]!, 1);
  next.find((s) => s.id === to.id)!.items.push(cmd.item);
  return { did: "moved", why: `moved "${cmd.item}" from "${cmd.from}" to "${cmd.to}"`, list: next };
}

// The rules of the id command, one sentence each. It holds no text, so it cannot check any.
// - A section id that is not there, or there twice: refuse and name the id.
// - A place with no item in it: refuse and name the place.
// - Already in place, or a renamed label: it cannot tell, so it moves whatever is at the place.
export function runId(cmd: IdCommand, list: List): Result {
  const same = (why: string): Result => ({ did: "refused", why, list });
  const find = (id: number): Section | string => {
    const hits = list.filter((s) => s.id === id);
    return hits.length === 1 ? hits[0]! : `${hits.length} sections have id ${id}`;
  };
  const from = find(cmd.fromSection);
  if (typeof from === "string") return same(from);
  const to = find(cmd.toSection);
  if (typeof to === "string") return same(to);
  const at = cmd.place - 1;
  if (at < 0 || at >= from.items.length)
    return same(`section ${from.id} has no item at place ${cmd.place}`);
  const next = copy(list);
  const item = from.items[at]!;
  next.find((s) => s.id === from.id)!.items.splice(at, 1);
  next.find((s) => s.id === to.id)!.items.push(item);
  return {
    did: "moved",
    why: `moved the item at place ${cmd.place} of section ${from.id} to section ${to.id}`,
    list: next,
  };
}
