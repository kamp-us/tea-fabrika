import * as Hidden from "@kalfa/diagnostics/Hidden";
import type { Fault, Reading } from "@kalfa/fabsh";
import { Entry, RoomId } from "@kalfa/kernel";
import type { Program } from "@kalfa/program";
import { Effect, Equal, Redacted, type Result, Schema } from "effect";

import { Read, type Listing } from "./Read.ts";
import { Tree } from "./Tree.ts";
import type { TreeChange } from "./TreeLedger.ts";
import { ProgramVersion } from "./version.ts";

export class PackRefused extends Schema.TaggedError<PackRefused>()("PackRefused", {
  reason: Schema.Literals(["invalid", "duplicate", "ambiguous", "missing", "mismatch"]),
  cause: Schema.optional(Hidden.Cause),
}) {}

export const mismatch = (cause?: unknown) =>
  new PackRefused({ reason: "mismatch", cause: Redacted.make(cause) });

const Selection = Schema.Struct({
  kind: Schema.Literal("program"),
  room: RoomId,
  name: Entry.fields.name,
  version: ProgramVersion,
  read: Read,
});
type Script = { readonly _tag: "script"; readonly reading: Reading };
type Native = { readonly _tag: "native"; readonly description: Program.Description };
/** Why a script could not be read: the line of its first fault in the reader's own words, or bytes that are no text. */
export type Unread =
  | { readonly _tag: "fault"; readonly line: number; readonly problem: string }
  | { readonly _tag: "text" };
/** It holds no reading, so nobody can check or run what was read of it. */
type Unreadable = { readonly _tag: "unreadable"; readonly why: Unread };
export const faultIn = (source: string, { range, explanation }: Fault) =>
  ({
    _tag: "fault",
    line: source.slice(0, range.start).split("\n").length,
    problem: explanation,
  }) satisfies Unread;
export type Inspection = typeof Selection.Type & (Script | Native);

export interface Loaded {
  readonly name: string;
  readonly version: ProgramVersion;
  /** Plain as the pack is read. In a project's own packs it is the supervised program the registry holds. */
  readonly program: Program.Any;
  readonly supervise: (options: Program.SuperviseOptions<never>) => Program.Any;
  readonly declaration: Program.Declaration;
  readonly implementation: unknown;
}

/** Recover the concrete input and service types only for the exact exports the host selected. */
function matches<D extends Program.Declaration, S extends Program.Setup<D>>(
  loaded: Loaded,
  entry: { readonly declaration: D; readonly implementation: Program.Implementation<D, S> },
): loaded is Omit<Loaded, "program"> & {
  readonly program: Extract<
    Result.Result.Success<ReturnType<typeof Program.bind<D, S, string>>>,
    Program.Plain
  >;
} {
  return loaded.declaration === entry.declaration && loaded.implementation === entry.implementation;
}

export const Pack = { matches };

export type Checked = { readonly path: string; readonly version: ProgramVersion } & (
  | { readonly detail: Script | Unreadable; readonly load?: never }
  | { readonly detail: Native; readonly load: Effect.Effect<Loaded, PackRefused> }
);

// Keep the trusted installation separate from the human reader's public mount.
const installations = new WeakMap<object, ReadonlyMap<string, ReadonlyMap<string, Checked>>>();
export const installed = (pack: ReturnType<typeof mount>) => installations.get(pack);

export function mount(
  changes: ReadonlyArray<typeof TreeChange.cases.added.Type>,
  rooms: ReadonlyMap<string, ReadonlyMap<string, Checked>>,
) {
  const direct = (listing: typeof Listing.Type, name: string) => {
    const entry = listing.entries.find((item) => item.name === name);
    const found = rooms.get(listing.read.room)?.get(name);
    return found && entry?.kind === "program" && entry.id === found.version ? found : undefined;
  };
  const inspect = Effect.fn("os.pack.inspect")(function* (path: string, name: string) {
    const listing = yield* (yield* Tree).open(path);
    const found = direct(listing, name);
    if (!found || found.path !== path + "/" + name)
      return yield* new PackRefused({ reason: "missing" });
    const { detail } = found;
    if (detail._tag === "unreadable") return yield* new PackRefused({ reason: "invalid" });
    const { read } = listing;
    return {
      kind: "program",
      room: read.room,
      name,
      read,
      version: found.version,
      ...structuredClone(detail),
    } satisfies Inspection;
  });
  const imports = Effect.fn("os.pack.imports")(function* (
    requests: ReadonlyArray<{ readonly path: string; readonly name: string }>,
  ) {
    const result = new Map<string, Inspection>();
    for (const { path, name } of requests) {
      const choice = yield* inspect(path, name);
      const previous = result.get(name);
      if (previous)
        return yield* new PackRefused({
          reason: previous.room === choice.room ? "duplicate" : "ambiguous",
        });
      result.set(name, choice);
    }
    return result;
  });
  const resolve = Effect.fn("os.pack.resolve")(function* (selection: unknown) {
    // Snapshot the caller's fields before the first wait. A description is never executable input.
    const { name, room, read, version } = yield* Schema.decodeUnknownEffect(Selection)(
      selection,
    ).pipe(Effect.mapError(mismatch));
    if (room !== read.room) return yield* mismatch();
    const tree = yield* Tree;
    const check = Effect.gen(function* () {
      const found = direct(yield* tree.resume(read), name);
      if (!found || found.version !== version || !found.load) return yield* mismatch();
      // Resume checks the uninterrupted read by id. Also check that this reviewed path still denotes it.
      const current = yield* tree.open(found.path.slice(0, -name.length - 1));
      if (!Equal.equals(current.read, read) || direct(current, name) !== found)
        return yield* mismatch();
      return found.load;
    });
    const load = yield* check;
    const loaded = yield* load;
    yield* Effect.asVoid(check);
    return loaded;
  });
  const pack = { changes, inspect, imports, resolve };
  installations.set(pack, rooms);
  return pack;
}
