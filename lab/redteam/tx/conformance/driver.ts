/**
 * Drives the tx prototype through the shared black-box suite, from outside, over real files.
 *
 * Storage: one file for each key, written to a temporary name and renamed, so one `set` is atomic. Every `get`, `set`
 * and `remove` the kernel makes counts as one storage call, whichever process makes it.
 *
 * `builtBrief` runs the builder's own Brief, `builtWatch` the builder's own Watch loop, where a `poll` moves a test
 * clock five minutes. The default runs the same kernel with two small programs of the adapter's, where the suite settles a point the
 * builder chose otherwise. Notes is always the builder's.
 */
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect, Exit, Layer, Schema, Scope } from "effect";
import { KeyValueStore, makeStringOnly } from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import type { Driver, Host, Said } from "../../../conformance/driver.ts";
import { Cell, Connection, Process, Program } from "../../../contenders/tx/kernel/index.ts";
import { Brief as BuiltBrief } from "../../../contenders/tx/programs/Brief.ts";
import { Notes } from "../../../contenders/tx/programs/Notes.ts";
import { Change, Changed, Folder, Watch as BuiltWatch } from "../../../contenders/tx/programs/Watch.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String });

/** Brief as the suite settles it: only a full list counts, and `repeated` looks at the last telling, matched or not. */
const known = Cell.make("brief/notes", { schema: Schema.Array(Note), initial: [] });
const last = Cell.make("brief/told", { schema: Schema.String, initial: "" });
const say = (tag: string, fields: Record<string, unknown>) =>
  Process.say(Schema.Record(Schema.String, Schema.Json) as any, { _tag: tag, ...fields });
const SuiteBrief = Program.make("brief", {
  inputs: {
    heard: Program.input(Schema.Struct({ text: Schema.String, notes: Schema.Array(Note) }), ({ text, notes }) =>
      text === "" ? Cell.set(known, notes) : Effect.void,
    ),
    changed: Program.input(Change, ({ path, change }) =>
      Effect.gen(function* () {
        const notes = (yield* Cell.get(known)).filter((note) => note.text.includes(path));
        const telling = JSON.stringify([change, notes.map((note) => note.id)]);
        const cell = Cell.at(last, path);
        if ((yield* Cell.get(cell)) === telling) return yield* say("repeated", { path });
        yield* Cell.set(cell, telling);
        yield* notes.length === 0 ? say("unmatched", { path }) : say("matched", { path, notes });
      }),
    ),
  },
});

/** Watch with one round of "every so often" as an input. The host is asked inside the step, as its `scan` does. */
const told = Cell.make("watch/told", { schema: Schema.String, initial: "" });
const SuiteWatch = Program.make("watch", {
  inputs: {
    scan: BuiltWatch.inputs.scan,
    poll: Program.input(Schema.Struct({}), () =>
      Effect.gen(function* () {
        for (const { path, change } of yield* (yield* Folder).changes) {
          const cell = Cell.at(told, path);
          if ((yield* Cell.get(cell)) === change) continue;
          yield* Cell.set(cell, change);
          yield* Process.say(Changed, { path, change });
        }
      }),
    ),
  },
});

const canonical = (event: any): Said | undefined => {
  const note = event.note === undefined ? undefined : { id: event.note.id, text: event.note.text };
  const notes = event.notes?.map((each: any) => ({ id: each.id, text: each.text }));
  switch (event._tag) {
    case "saved":
      return { tag: "saved", data: note };
    case "found":
      return { tag: "found", data: { text: event.text, notes } };
    case "archived":
      return { tag: "archived", data: { id: event.note.id } };
    case "missing":
      return { tag: "missing", data: { id: event.id } };
    case "scanned":
      return { tag: "scanned", data: { changes: event.changes } };
    case "changed":
      return { tag: "changed", data: { path: event.path, change: event.change } };
    case "matched":
      return { tag: "matched", data: { path: event.path, notes } };
    case "unmatched":
    case "repeated":
      return { tag: event._tag, data: { path: event.path } };
    default:
      return undefined; // `undone`, `redone`, `nothing`: the suite has no such events
  }
};

export interface Options {
  /** The builder's own Brief, unchanged. */
  readonly builtBrief?: boolean;
  /** The builder's own Watch loop, unchanged. */
  readonly builtWatch?: boolean;
  /** An armed kill falls right after the storage call's bytes landed, and not right before the call. */
  readonly killAfterLanding?: boolean;
  /** Counts the armed kills that really fired, by the call they hit. */
  readonly onKill?: (call: string) => void;
}

export const make = (name: string, options: Options = {}): Driver => ({
  name,
  can: { undo: true, watch: true, brief: true, killAtStorageCall: true },
  start: async (dir: string, host: Host) => {
    let dead = false;
    let armed = Number.POSITIVE_INFINITY;
    let died: () => void = () => {};
    const death = new Promise<never>((_, reject) => (died = () => reject(new Error("this copy was killed"))));
    death.catch(() => undefined);
    const die = () => {
      dead = true;
      died();
    };
    /** One storage call. A dead copy's calls never answer, as a dead process's never do. */
    const call = <A>(label: string, apply: () => A): Effect.Effect<A> =>
      Effect.suspend(() => {
        if (dead) return Effect.never;
        armed -= 1;
        if (armed <= 0) {
          if (options.killAfterLanding === true) apply();
          options.onKill?.(label);
          die();
          return Effect.never;
        }
        return Effect.succeed(apply());
      });
    const file = (key: string) => join(dir, encodeURIComponent(key));
    const store = Layer.succeed(KeyValueStore)(
      makeStringOnly({
        get: (key: string) => call(`get ${key}`, () => (existsSync(file(key)) ? readFileSync(file(key), "utf8") : undefined)),
        set: (key: string, value: string) =>
          call(`set ${key}`, () => {
            writeFileSync(`${file(key)}.tmp`, value);
            renameSync(`${file(key)}.tmp`, file(key));
          }),
        remove: (key: string) => call(`remove ${key}`, () => rmSync(file(key), { force: true })),
        clear: Effect.die("not used"),
        size: Effect.die("not used"),
        keys: Effect.die("not used"),
      } as any),
    );
    const folder = Layer.succeed(Folder)({ changes: Effect.promise(() => host.changes("repo") as Promise<any>) });
    const scope = Scope.makeUnsafe();
    const clockFile = join(dir, "clock.txt");
    const context = await Effect.runPromise(Layer.buildWithScope(Layer.mergeAll(store, folder, TestClock.layer()), scope));
    const run = <A>(effect: Effect.Effect<A, any, any>): Promise<A> =>
      Promise.race([Effect.runPromise(Effect.provideContext(effect, context as any) as Effect.Effect<A>), death]);

    // The file holds the time before the clock does, so a kill in a poll leaves a time a restart can go on from.
    const setTime = (ms: number) => Effect.andThen(Effect.sync(() => writeFileSync(clockFile, String(ms))), TestClock.setTime(ms));
    const time = () => (existsSync(clockFile) ? Number(readFileSync(clockFile, "utf8")) : 0);
    const world = await run(
      Effect.gen(function* () {
        if (options.builtWatch === true) yield* TestClock.setTime(time());
        const processes: Record<string, Process.Process<any>> = {
          "notes-a": yield* Process.open(Notes, "notes-a"),
          "notes-b": yield* Process.open(Notes, "notes-b"),
          watch: yield* Process.open((options.builtWatch === true ? BuiltWatch : SuiteWatch) as any, "watch"),
          brief: yield* Process.open((options.builtBrief === true ? BuiltBrief : SuiteBrief) as any, "brief"),
        };
        const wires = [
          { from: "notes-a", event: "found", input: "heard" },
          { from: "watch", event: "changed", input: "changed" },
        ];
        for (const { from, event, input } of wires)
          yield* Effect.forkScoped(Connection.run({ from: processes[from]!, event, to: processes["brief"]!, input }));
        return { processes, wires };
      }).pipe(Effect.provideService(Scope.Scope, scope)) as any,
    ) as { processes: Record<string, Process.Process<any>>; wires: ReadonlyArray<{ from: string; event: string; input: string }> };

    /** The adapter's memory of the polls it already made: the builder's loop takes no message, so it has no id. */
    const polled = new Set<string>();
    const nextScan = Cell.make("watch/nextScan", { schema: Schema.Number, initial: 0 });
    const pause = () => new Promise((resolve) => setImmediate(resolve));
    const until = async (what: string, done: () => Promise<boolean>) => {
      for (let i = 0; i < 2000; i++) {
        if (dead) throw new Error("this copy was killed");
        if (await done()) return;
        await pause();
      }
      throw new Error(`the world did not come to rest: ${what}`);
    };

    const rested = async () => (await run(world.processes["watch"]!.transact(Cell.get(nextScan)) as any) as number) > time();
    // The builder's Watch scans once as soon as it opens. Let that finish, as the suite's first operation is not it.
    if (options.builtWatch === true) await until("the first scan", rested);

    return {
      send: async (process, input) => {
        if (dead) throw new Error("this copy was killed");
        if (options.builtWatch === true && input.tag === "poll") {
          if (polled.has(input.id)) return;
          await until("before a poll", rested);
          await run(setTime(time() + 5 * 60_000));
          await until("after a poll", rested);
          polled.add(input.id);
          return;
        }
        await run(world.processes[process]!.send(input.tag, input.data as never, { id: input.id }) as any);
      },
      settle: () =>
        until("a connection", async () => {
          for (const { from, event, input } of world.wires) {
            const cursor = Cell.make(`kalfa/heard/${from}/${event}/${input}`, { schema: Schema.Int, initial: 0 });
            const at = await run(world.processes["brief"]!.transact(Cell.get(cursor)) as any);
            if (at !== (await run(world.processes[from]!.events)).length) return false;
          }
          return true;
        }),
      said: async (process) => {
        if (dead) throw new Error("this copy was killed");
        return (await run(world.processes[process]!.events)).flatMap((event) => canonical(event) ?? []);
      },
      kill: async () => {
        die();
        // Drop the fibers too. The dead store lets nothing out.
        void Effect.runPromise(Scope.close(scope, Exit.void)).catch(() => undefined);
      },
      killAtStorageCall: (n) => {
        armed = n;
      },
    };
  },
});
