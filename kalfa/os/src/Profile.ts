import { importPath, read, type Fault, type SourceHandle } from "@kalfa/fabsh";
import { Entry } from "@kalfa/kernel";
import { Match, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

const Source = Schema.Struct({ name: Entry.fields.name, room: Schema.NonEmptyString });
type Source = typeof Source.Type;
export const Switch = Schema.Struct({
  id: Schema.NonEmptyString,
  previous: Source,
  proposed: Source,
});
export type Switch = typeof Switch.Type;
export const Choice = Schema.TaggedUnion({
  selected: { source: Source, implicit: Schema.optionalKey(Schema.Literal(true)) },
  offered: { change: Switch },
  declined: { change: Switch },
  withdrawn: { id: Schema.NonEmptyString, previous: Source },
});
export type Choice = typeof Choice.Type;
export const previous = (choice: Choice) =>
  Choice.match(choice, {
    selected: (c) => c.source,
    offered: (c) => c.change.previous,
    declined: (c) => c.change.previous,
    withdrawn: (c) => c.previous,
  });
export const localRoom = (home: string, path: string) =>
  path === home ? "home" : path === home + "/bin" ? "home-bin" : undefined;
export const roomPath = (home: string, room: string) => (room === "home" ? home : home + "/bin");

/** A missing intermediate room cannot be skipped by normalizing away the next '..'. */
export function resolvePath(home: string, base: string, path: string) {
  const absolute = path.startsWith("/")
    ? path
    : path.startsWith("~")
      ? home + path.slice(1)
      : base + "/" + path;
  const handle = { path: base + "/_" };
  const parts = absolute.split("/");
  for (let i = 1; i < parts.length; i++) {
    const prefix = importPath(handle, parts.slice(0, i + 1).join("/"));
    if (!prefix || (prefix.startsWith(home + "/") && !localRoom(home, prefix))) return;
    if (parts[i + 1] === ".." && !localRoom(home, prefix) && prefix !== "/users") {
      // Public routes keep their walk for Selection. Never erase an unchecked parent of a local entry.
      const final = importPath(handle, absolute);
      return final && !localRoom(home, final) && !final.startsWith(home + "/")
        ? absolute
        : undefined;
    }
  }
  return importPath(handle, absolute);
}

export function projection(text: string, handle: SourceHandle, home: string) {
  const { nodes, tokens, faults } = read(text, "script", handle);
  const sources = new Map<string, Source>();
  const malformed = (fault: Fault) => ({ fault });
  // Faults at end of file can follow a gap. A fault at the start of the next line
  // belongs to that line, even when the previous line held an import.
  let first = true;
  let start: number | undefined;
  for (const token of tokens) {
    if (token.kind === "break") {
      if (start !== undefined) {
        const fault = faults.find(
          (f) => f.range.start >= start! && f.range.start <= token.range.start,
        );
        if (fault) return malformed(fault);
      }
      first = true;
      start = undefined;
    } else if (first && token.kind !== "gap") {
      first = false;
      if (token.raw === "from") start = token.range.start;
    }
  }
  if (start !== undefined) {
    const fault = faults.find((f) => f.range.start >= start!);
    if (fault) return malformed(fault);
  }
  for (const line of nodes) {
    const item = Match.value(line).pipe(
      Match.tag("imports", (n) => n),
      Match.orElse(() => undefined),
    );
    if (!item) continue;
    const room = resolvePath(home, home, item.room.text) ?? item.room.text;
    for (const name of item.names) {
      if (sources.has(name.text))
        return malformed({
          range: name.range,
          code: "duplicate",
          explanation: "Import this name once.",
          related: [],
        });
      sources.set(name.text, { room, name: name.text });
    }
  }
  return { sources, fault: faults[0] };
}

export const selected = (source: Source): Choice => ({ _tag: "selected", source });
export function refresh(choices: readonly Choice[], sources: ReadonlyMap<string, Source>) {
  const next = new Map(sources);
  const result = choices.map((choice): Choice => {
    const old = previous(choice);
    const source = next.get(old.name);
    next.delete(old.name);
    if (!source) {
      if (
        Choice.isAnyOf(["withdrawn", "declined"])(choice) ||
        (Choice.guards.selected(choice) && choice.implicit)
      )
        return choice;
      return { _tag: "withdrawn", previous: old, id: SecureRandom.uuidV4Unsafe() };
    }
    if (source.room === old.room) return selected(source);
    if ("change" in choice && choice.change.proposed.room === source.room) return choice;
    return {
      _tag: "offered",
      change: { previous: old, proposed: source, id: SecureRandom.uuidV4Unsafe() },
    };
  });
  return [...result, ...[...next.values()].map(selected)];
}
