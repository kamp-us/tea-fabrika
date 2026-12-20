// The editor asks about a position. Enter still checks the exact original text.
import { parseFab } from "./reader.mjs";

export function position(source, entry, cursor = source.length) {
  // Observe the grammar before it consumes the word. Keep the suffix in the
  // parse so a gap before an existing word cannot turn into a second name.
  let slot;
  parseFab(source, entry, "()", (t, want) => {
    if (slot) return;
    if (want.kind === "argument" && t.kind !== "word" && ![" ", "\t"].includes(source[cursor - 1]))
      return;
    if (t.kind === "word" && t.start <= cursor && cursor <= t.end) {
      slot = { ...want, start: t.start, end: t.end, prefix: source.slice(t.start, cursor) };
    } else if (
      cursor === t.start &&
      (t.kind === "end" ||
        t.kind === "break" ||
        (t.kind === "sign" && t.value === ")" && [" ", "\t", "("].includes(source[cursor - 1])))
    ) {
      slot = { ...want, start: cursor, end: cursor, prefix: "" };
    }
  });
  return slot ?? null;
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
