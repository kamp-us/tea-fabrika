// The adapter from the "atom" prototype to the shared black-box suite (`lab/conformance`).
//
// The store is real files, each written whole (a temporary file, then a rename), and EVERY `get` and `set` counts as a
// storage call. Upstream's own `layerFileSystem` is not used: its `set` empties the file first, so a reader or a crash can
// meet half a record. That is a finding of its own, see `torn.test.ts`. `said` and `settle` read the files, not the running copy's memory.
//
// What the adapter had to settle:
// - Brief: the prototype keeps any `found`, also a search's. `brief: "as built"` runs it so. `brief: "full list"` guards
//   the `heard` input, as an author would. The guard needs the event's `text`, which arrives only because a connection hands
//   the raw event to the handler without decoding it with the input's schema.
// - Undo: Notes with Undo is not a program of the prototype, so it is put together here the way its T9 test does it.
// - `settle`: the public surface cannot say whether a connection has caught up. The adapter compares the sender's events
//   with the ids of the receiver's records on disk.
import { existsSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Effect, Exit, Layer, Schema, Scope } from "effect";
import { KeyValueStore } from "effect/persistence";
import type { Driver, Running, Said } from "../../conformance/driver.ts";
import * as Kalfa from "../../contenders/atom/kernel.ts";
import * as Undo from "../../contenders/atom/lib/undo.ts";
import { Brief } from "../../contenders/atom/programs/brief.ts";
import * as N from "../../contenders/atom/programs/notes.ts";
import * as Watch from "../../contenders/atom/programs/watch.ts";

const empty = Schema.Struct({});
const undo = Undo.make("notes/undo", { except: [N.ids.state] });
const Notes = Kalfa.make("notes", {
  events: Schema.Union([...N.Notes.events.members, Undo.Undone, Undo.Redone, Undo.NothingToUndo]),
  inputs: {
    save: Kalfa.input(N.Notes.inputs.save.schema, (input) => undo.track(N.save(input))),
    archive: Kalfa.input(N.Notes.inputs.archive.schema, (input) => undo.track(N.archive(input))),
    find: N.Notes.inputs.find,
    undo: Kalfa.input(empty, () => undo.undo(Kalfa.say)),
    redo: Kalfa.input(empty, () => undo.redo(Kalfa.say)),
  },
});
const FullListBrief = Kalfa.make("brief", {
  events: Brief.events,
  inputs: {
    ...Brief.inputs,
    heard: Kalfa.input(Brief.inputs.heard.schema, (input) =>
      ((input as { text?: string }).text ?? "") === "" ? Brief.inputs.heard.handler(input) : Effect.void,
    ),
  },
});

interface StoredRecord {
  readonly seq: number;
  readonly id: string | null;
  readonly events: ReadonlyArray<any>;
}

const read = (dir: string, prefix: string): ReadonlyArray<StoredRecord> =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((file) => !file.endsWith(".tmp") && decodeURIComponent(file).startsWith(`${prefix}/step/`))
        .map((file) => JSON.parse(readFileSync(join(dir, file), "utf8")) as StoredRecord)
        .sort((left, right) => left.seq - right.seq)
    : [];

const plain = (notes: ReadonlyArray<any>) => notes.map(({ id, text }) => ({ id, text }));
const canonical = (event: any): Said | undefined => {
  switch (event._tag) {
    case "saved":
      return { tag: "saved", data: { id: event.note.id, text: event.note.text } };
    case "found":
      return { tag: "found", data: { text: event.text, notes: plain(event.notes) } };
    case "archived":
      return { tag: "archived", data: { id: event.note.id } };
    case "matched":
      return { tag: "matched", data: { path: event.path, notes: plain(event.notes) } };
    case "undone":
    case "redone":
    case "nothing-to-undo":
      return undefined;
    default: {
      const { _tag, ...data } = event;
      return { tag: _tag, data };
    }
  }
};

export interface Options {
  readonly brief: "as built" | "full list";
  /** Ways to break the run on purpose, to check that this adapter lets the suite see a fault. */
  readonly fault?: "no ids" | "forget the last record" | undefined;
}

/** How many armed kills really fired, over all runs of this adapter. */
export const kills = { fired: 0 };

export const make = (options: Options): Driver => ({
  name: `atom, brief ${options.brief}`,
  can: { undo: true, watch: true, brief: true, killAtStorageCall: true },
  start: async (dir, host) => {
    let dead = false;
    let armed = Number.POSITIVE_INFINITY;
    let onDeath: () => void = () => {};
    const death = new Promise<never>((_, reject) => (onDeath = () => reject(new Error("this copy was killed"))));
    death.catch(() => undefined);
    const die = () => {
      dead = true;
      onDeath();
    };
    // A dead copy never comes back from a storage call, as a dead process would not.
    const call = Effect.suspend(() => {
      if (!dead && --armed <= 0) {
        kills.fired++;
        die();
      }
      return dead ? Effect.never : Effect.void;
    });
    const counted = Layer.succeed(
      KeyValueStore.KeyValueStore,
      KeyValueStore.makeStringOnly({
        get: (key) =>
          Effect.andThen(
            call,
            Effect.sync(() => (existsSync(join(dir, encodeURIComponent(key))) ? readFileSync(join(dir, encodeURIComponent(key)), "utf8") : undefined)),
          ),
        set: (key, value) =>
          Effect.andThen(
            call,
            Effect.promise(async () => {
              const file = join(dir, encodeURIComponent(key));
              await writeFile(`${file}.tmp`, value);
              renameSync(`${file}.tmp`, file);
            }),
          ),
        remove: () => Effect.void,
        clear: Effect.void,
        size: Effect.succeed(0),
        keys: Effect.succeed([]),
      }),
    );

    const scope = Effect.runSync(Scope.make());
    const watchHost = Layer.succeed(Watch.Host, { changed: (folder) => Effect.promise(() => host.changes(folder)) });
    const world = await Effect.runPromise(
      Effect.gen(function* () {
        const a = yield* Kalfa.open(Notes, "notes-a");
        const b = yield* Kalfa.open(Notes, "notes-b");
        const watch = yield* Kalfa.open(Watch.make("repo", 1000), "watch");
        const brief = yield* Kalfa.open(options.brief === "full list" ? FullListBrief : Brief, "brief");
        yield* Kalfa.connect(a, "found", brief, "heard");
        yield* Kalfa.connect(watch, "changed", brief, "changed");
        return { "notes-a": a, "notes-b": b, watch, brief } as Record<string, Kalfa.Process<any, any>>;
      }).pipe(Effect.provide(counted), Scope.provide(scope)),
    );

    const alive = () => {
      if (dead) throw new Error("this copy was killed");
    };
    const said = (process: string) =>
      read(dir, `${process.startsWith("notes") ? "notes" : process}/${process}`);
    const wires = [
      ["notes-a", "found", "notes/notes-a.found->heard"],
      ["watch", "changed", "watch/watch.changed->changed"],
    ] as const;

    const running: Running = {
      send: async (process, input) => {
        alive();
        const poll = input.tag === "poll";
        const step = world[process]!.send(poll ? "tick" : input.tag, poll ? { at: 0 } : input.data, options.fault === "no ids" ? {} : { id: input.id });
        await Promise.race([Effect.runPromise((step as Effect.Effect<unknown, unknown, Watch.Host>).pipe(Effect.provide(watchHost))), death]);
        alive();
      },
      settle: async () => {
        for (;;) {
          alive();
          const handled = new Set(said("brief").map((record) => record.id));
          const waiting = wires.some(([process, tag, name]) =>
            said(process).some((record) =>
              record.events.some((event, index) => event._tag === tag && !handled.has(`${name}#${record.seq}.${index}`)),
            ),
          );
          if (!waiting) return;
          await new Promise((resolve) => setTimeout(resolve, 1));
        }
      },
      said: async (process) => {
        alive();
        return said(process).flatMap((record) => record.events.map(canonical).filter((event) => event !== undefined));
      },
      kill: async () => {
        die();
        if (options.fault === "forget the last record") {
          const last = said("notes-a").at(-1);
          if (last !== undefined) rmSync(join(dir, encodeURIComponent(`notes/notes-a/step/${last.seq}`)), { force: true });
        }
        void Effect.runPromise(Scope.close(scope, Exit.void)).catch(() => undefined);
      },
      killAtStorageCall: (n) => {
        armed = n;
      },
    };
    return running;
  },
});
