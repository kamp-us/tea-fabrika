import * as Hidden from "@kalfa/diagnostics/Hidden";
import { Process } from "@kalfa/program";
import { Context, Effect, Result, Schema } from "effect";

export const Access = Schema.Literals(["read", "write", "use"]);
export type Access = typeof Access.Type;

const Name = Schema.String.check(Schema.isPattern(/^(?!\.{1,2}$)[^\s/\\"']+$/u));
export const RoomId = Name.check(Schema.isPattern(/^[^#:]+$/u));
const Mode = Schema.Literals(["own", "inherited"]);
export const Entry = Schema.Struct({
  name: Name,
  kind: Schema.Literals(["room", "file", "program", "process"]),
  id: Schema.NonEmptyString,
});
type Entry = typeof Entry.Type;
export const Detail = Schema.Struct({
  id: RoomId,
  access: Mode,
  label: Schema.optionalKey(Schema.String),
});
type Detail = typeof Detail.Type;
export const TreeChange = Schema.TaggedUnion({
  added: {
    parent: RoomId,
    entry: Entry,
    access: Schema.optionalKey(Mode),
    label: Schema.optionalKey(Schema.String),
    room: Schema.optionalKey(RoomId),
  },
  renamed: { parent: RoomId, room: RoomId, name: Name },
  restricted: { room: RoomId },
});
type TreeChange = typeof TreeChange.Type;

export class TreeRefused extends Schema.TaggedError<TreeRefused>()("TreeRefused", {
  reason: Schema.Literals(["invalid", "unauthenticated", "denied", "ended", "unavailable"]),
  cause: Schema.optional(Hidden.Cause),
}) {}

export class RoomDoor extends Context.Service<
  RoomDoor,
  {
    readonly check: (room: string, access: Access) => Result.Result<void, TreeRefused>;
    readonly remove?: (room: string) => Result.Result<void, TreeRefused>;
  }
>()("@kalfa/kernel/RoomDoor") {}

const tops = ["bin", "users", "packs", "proc", "etc", "public", "private"];
const denied = () => new TreeRefused({ reason: "denied" });
const invalid = () => Result.fail(new TreeRefused({ reason: "invalid" }));

interface Room {
  readonly parent?: string;
  readonly entries: Map<string, Entry>;
  detail: Detail;
}

/** One fold per view. No room moves or changes id, even when its name is reused. */
export class Directory {
  readonly rooms = new Map<string, Room>();
  readonly processes = new Map<string, string>();

  constructor() {
    const entries = new Map<string, Entry>();
    this.rooms.set("root", { entries, detail: { id: "root", access: "own" } });
    for (const id of tops) {
      entries.set(id, { name: id, kind: "room", id });
      this.rooms.set(id, { parent: "root", entries: new Map(), detail: { id, access: "own" } });
    }
  }

  apply(change: TreeChange): Result.Result<void, TreeRefused> {
    if (change._tag === "restricted") {
      const child = this.rooms.get(change.room);
      if (child?.detail.access !== "inherited") return invalid();
      child.detail = { ...child.detail, access: "own" };
      return Result.void;
    }
    const { parent } = change;
    const container = this.rooms.get(parent);
    if (!container || parent === "root") return invalid();
    const { entries } = container;
    if (change._tag === "renamed") {
      if (parent === "private" || entries.has(change.name)) return invalid();
      const old = Array.from(entries.values()).find(
        (e) => e.kind === "room" && e.id === change.room,
      );
      if (!old) return invalid();
      entries.delete(old.name);
      entries.set(change.name, { ...old, name: change.name });
      return Result.void;
    }
    const { entry, access, label, room } = change;
    const { name, kind, id } = entry;
    if (entries.has(name) || (parent === "proc") !== (kind === "process")) return invalid();
    if (
      parent === "private" &&
      (kind !== "room" || access !== "own" || name !== id || label === undefined)
    )
      return invalid();
    if (parent !== "private" && label !== undefined) return invalid();
    if (kind !== "room" && access !== undefined) return invalid();
    if (kind !== "process" && room !== undefined) return invalid();
    if (kind === "process") {
      if (room === undefined || !this.rooms.has(room) || name !== id || !Schema.is(Process.Id)(id))
        return invalid();
      this.processes.set(id, room);
    }
    if (kind === "room") {
      if (this.rooms.has(id) || !Schema.is(RoomId)(id)) return invalid();
      const detail = { id, access: access ?? "inherited" };
      this.rooms.set(id, {
        parent,
        entries: new Map(),
        detail: label === undefined ? detail : { ...detail, label },
      });
    }
    entries.set(name, entry);
    return Result.void;
  }

  route(id: string): string[] {
    const ids: string[] = [];
    let current: string | undefined = id;
    while (current !== undefined) {
      ids.push(current);
      current = this.rooms.get(current)?.parent;
    }
    return ids.reverse();
  }
}

const isName = Schema.is(Name);

/** By name for an open, by id for a resume. No path or intermediate room in a refusal. */
export const browse = Effect.fnUntraced(function* (
  view: Directory,
  target: string | { readonly room: string },
) {
  const { check } = yield* RoomDoor;
  let room = "root";
  if (typeof target === "string") {
    const names = target === "/" ? [] : target.slice(1).split("/");
    if (!target.startsWith("/") || !names.every(isName))
      return yield* new TreeRefused({ reason: "invalid" });
    yield* Effect.fromResult(check(room, "read"));
    for (const name of names) {
      const child = view.rooms.get(room)?.entries.get(name);
      if (child?.kind !== "room") return yield* denied();
      room = child.id;
      yield* Effect.fromResult(check(room, "read"));
    }
  } else {
    room = target.room;
    for (const id of view.route(room)) yield* Effect.fromResult(check(id, "read"));
  }
  const parent = view.rooms.get(room);
  if (!parent) return yield* denied();
  const entries: Entry[] = [];
  const rooms: Detail[] = [];
  for (const entry of parent.entries.values()) {
    const ids =
      entry.kind === "room"
        ? [entry.id]
        : entry.kind === "process"
          ? view.route(view.processes.get(entry.id) ?? "")
          : [];
    let hidden = false;
    for (const id of ids) {
      const answer = check(id, "read");
      if (Result.isFailure(answer)) {
        if (answer.failure.reason !== "denied") return yield* answer.failure;
        hidden = true;
        break;
      }
    }
    if (hidden) continue;
    entries.push(entry);
    if (entry.kind === "room") {
      const child = view.rooms.get(entry.id);
      if (!child) return yield* new TreeRefused({ reason: "unavailable" });
      rooms.push(child.detail);
    }
  }
  return { room, entries, rooms };
});
