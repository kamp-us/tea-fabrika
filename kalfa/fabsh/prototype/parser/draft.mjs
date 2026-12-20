// The editor asks about a position. Enter still checks the exact original text.
import { parseFab } from "./reader.mjs";

export function position(source, entry, cursor = source.length) {
  const { tokens } = parseFab(source, entry);
  const token = tokens.find((t) => t.start <= cursor && cursor <= t.end && t.kind === "word");
  // Ask the existing grammar what fits at the beginning of the name.
  // A full parse of "from . use la" alone has no error to ask.
  function expectAt(at) {
    const prefix = parseFab(source.slice(0, at), entry);
    return prefix.errors.find((e) => e.expected && e.start === at)?.expected;
  }
  if (token) {
    const want = expectAt(token.start);
    if (want)
      return {
        ...want,
        start: token.start,
        end: token.end,
        prefix: source.slice(token.start, cursor),
      };
  }
  const expected = expectAt(cursor);
  return expected ? { ...expected, start: cursor, end: cursor, prefix: "" } : null;
}

// Only names already visible to this caller are supplied. This is a small
// candidate query, not the menu or the empty prompt's waiting questions.
export function suggestions(target, visible) {
  if (!target) return [];
  const words =
    target.kind === "event"
      ? visible.events.get(target.actor)
      : target.kind === "import"
        ? visible.imports.get(target.room)
        : target.kind === "actor"
          ? visible.actors
          : target.kind === "room"
            ? visible.rooms
            : [];
  return (words ?? []).filter((word) => word.toLowerCase().startsWith(target.prefix.toLowerCase()));
}
