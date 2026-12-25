/**
 * A room for the caller's lines: a pack that says which program a word starts, the processes that run, and the wiring of
 * one design. Replacing a program is a change of the pack. The caller's lines do not change.
 */
import { Effect, Layer, Scope } from "effect";

import { Connection, type Program } from "../../../candidates/joined/kalfa/index.ts";
import { Brief, BriefLayer } from "../../../candidates/joined/programs/Brief.ts";
import {
  Watch as TimedWatch,
  WatchLayer as TimedWatchLayer,
} from "../../../candidates/joined/programs/Watch.ts";
import { folder, one, rows, said, until } from "../../../candidates/joined/test/support.ts";
import { read as parse } from "../caller.ts";
import {
  BriefAsk,
  BriefAskLayer,
  BriefLook,
  BriefLookLayer,
  Notebook,
  Unavailable,
} from "../programs/Brief.ts";
import { Notes, NotesLayer } from "../programs/Notes.ts";
import { type Change, Watch, WatchLayer, Worktree } from "../programs/Watch.ts";
import { Ends, Join, JoinLayer } from "../wire/Join.ts";

export { folder, rows, said, until };
type Handle = Awaited<ReturnType<typeof one<Program.Any>>>;
type Entry = readonly [
  program: Program.Any,
  layer: (world: World) => Layer.Layer<any, never, never>,
];
export type Pack = Readonly<Record<string, Entry>>;
export type Design = "control" | "join" | "ask";

/** Something a test can hold shut and open. */
export const gate = () => {
  let open = () => {};
  let reach = () => {};
  const wait = new Promise<void>((resolve) => void (open = resolve));
  const reached = new Promise<void>((resolve) => void (reach = resolve));
  return { wait, reached, open: () => open(), reach: () => reach() };
};

export class World {
  readonly dir = folder();
  /** The local Git of the fake project. */
  git: ReadonlyArray<Change> = [{ path: "src/cart.ts", change: "c1" }];
  /** The processes that run, by the name the caller gave them. */
  readonly live = new Map<string, Handle>();
  /** Why a name does not run. */
  readonly down = new Map<string, string>();
  /** The process behind a name. A name is a label: taking a name to another process changes this and no line. */
  readonly ids = new Map<string, string>();
  /** The start lines so far, as a start file would keep them. */
  readonly started: Array<{
    readonly word: string;
    readonly name: string;
    readonly args: Record<string, string | number>;
  }> = [];
  /** Counted for the tests. */
  readonly count = { reads: 0, handed: 0, scans: 0 };
  /** A test puts something here to stop or lose a hand-over. */
  hold: {
    readonly before?: () => Promise<void>;
    readonly after?: () => Promise<void>;
    readonly read?: () => Promise<void>;
    readonly afterRead?: () => Promise<void>;
  } = {};
  /** Where a new connection starts. The product's rule is `now`. */
  since: "now" | "first" = "now";
  pack: Pack;
  readonly design: Design;
  private wired = false;
  private lines = 0;

  constructor(design: Design, notes: Entry = [Notes, () => NotesLayer]) {
    this.design = design;
    const worktree = Layer.succeed(Worktree, {
      changes: () => Effect.sync(() => (this.count.scans++, this.git)),
    });
    const notebook = Layer.succeed(Notebook, { active: Effect.suspend(() => this.active("mine")) });
    this.pack = {
      notes,
      watch:
        design === "control"
          ? [TimedWatch, () => TimedWatchLayer.pipe(Layer.provide(worktree))]
          : [Watch, () => WatchLayer.pipe(Layer.provide(worktree))],
      brief:
        design === "control"
          ? [Brief, () => BriefLayer]
          : design === "join"
            ? [BriefLook, () => BriefLookLayer]
            : [
                BriefAsk,
                () => BriefAskLayer.pipe(Layer.provide(notebook)) as Layer.Layer<any, never, never>,
              ],
    };
  }

  /** Reads the active notes of whatever a name stands for now. No process, or one that does not answer, is not an empty list. */
  active(name: string) {
    return Effect.suspend(() => {
      this.count.reads++;
      const handle = this.live.get(name);
      if (handle === undefined)
        return Effect.fail(
          new Unavailable({ why: this.down.get(name) ?? `@${name} is not running` }),
        );
      return Effect.tryPromise({
        try: async () => {
          await this.hold.read?.();
          const notes = await (handle.run(handle.p.view("active" as never)) as Promise<
            ReadonlyArray<any>
          >);
          // A test stands here to change the notes while a reading is on its way.
          await this.hold.afterRead?.();
          return notes;
        },
        catch: (error) => new Unavailable({ why: String(error).slice(0, 120) }),
      });
    });
  }

  private async open(name: string, word: string, args: Record<string, string | number>) {
    const [program, layer] = this.pack[word]!;
    try {
      this.live.set(
        name,
        await one(this.dir, program, layer(this) as never, {
          id: this.ids.get(name) ?? name,
          ...(Object.keys(args).length === 0 ? {} : { args }),
        }),
      );
      this.down.delete(name);
      return "started";
    } catch (error) {
      const why = String(error).replace(/\s+/g, " ");
      this.down.set(name, why);
      return `not started: ${why.slice(0, 400)}`;
    }
  }

  /** Sends one line of the caller. `id` names the message: the same id again is the same message, sent again. */
  async line(text: string, id = `line-${this.lines++}`): Promise<string> {
    const line = parse(text);
    if (line.kind === "start") {
      this.started.push(line);
      return this.open(line.name, line.word, line.args);
    }
    const handle = this.live.get(line.name);
    if (handle === undefined) return `refused: @${line.name} is not running`;
    const exit = String(await handle.exit(line.input, line.data, id)).replace(/\s+/g, " ");
    return exit.startsWith("Success") ? "ok" : exit.slice(0, 300);
  }

  /** Sends a line that has a reply, and gives the reply. */
  async ask(text: string, id: string): Promise<unknown> {
    const line = parse(text);
    if (line.kind !== "input") throw new Error("not an input");
    const handle = this.live.get(line.name);
    if (handle === undefined) return `refused: @${line.name} is not running`;
    return handle.tell(line.input, line.data, id);
  }

  /** The wiring of the design, made once the caller's processes run, and made again under the same names at each open. */
  async wire() {
    this.wired = true;
    const connect = (name: string, from: string, event: string, to: string, input: string) => {
      const [a, b] = [this.live.get(from), this.live.get(to)];
      if (a === undefined || b === undefined) return Promise.resolve();
      return a.run(
        Effect.provideService(
          Connection.make(name, { from: a.p, event, to: b.p, input, since: this.since } as never),
          Scope.Scope,
          a.scope,
        ) as never,
      );
    };
    if (this.design === "control") {
      // @mine: found -> @today.heard { text: text, notes: notes }      fabsh can write this edge today
      await connect("full-list", "mine", "found", "today", "heard");
      // @tree: changed -> @today.changed { path: path, change: change }   and this one
      await connect("changes", "tree", "changed", "today", "changed");
    } else if (this.design === "ask") {
      // @tree: scanned -> @today.scanned { changes: changes }           fabsh can write this edge today
      // `brief with { notebook: @mine } as today` is in fabsh's grammar. Whether a program of a pack can fill a role is not shown here.
      await connect("scans", "tree", "scanned", "today", "scanned");
    } else {
      // @tree: scanned -> @today.look { changes: changes, notes: @mine.active }   PROPOSED: no edge of fabsh reads an output today
      const ends = Layer.succeed(Ends, {
        read: Effect.suspend(() => this.active("mine")),
        deliver: (both, id) =>
          Effect.promise(async () => {
            await this.hold.before?.();
            this.count.handed++;
            const today = this.live.get("today");
            if (today === undefined) throw new Error("@today is not running");
            await today.run(
              today.p.send("look" as never, both as never, { id: `join.${id}` }) as never,
            );
            await this.hold.after?.();
          }),
      });
      this.live.set(
        "join",
        (await one(this.dir, Join, JoinLayer.pipe(Layer.provide(ends)) as never, {
          id: "join",
        })) as never,
      );
      await connect("scans", "tree", "scanned", "join", "heard");
    }
  }

  /** Stops some processes with no clean end, or all of them. */
  async kill(...names: ReadonlyArray<string>) {
    for (const name of names.length === 0 ? [...this.live.keys()] : names) {
      await this.live.get(name)?.kill();
      this.live.delete(name);
    }
  }

  /** Stops everything and starts it again from the start lines, with the pack as it is now. */
  async reopen(change: { readonly notes?: Entry } = {}) {
    await this.kill();
    if (change.notes !== undefined) this.pack = { ...this.pack, notes: change.notes };
    const results: Record<string, string> = {};
    for (const { args, name, word } of this.started)
      results[name] = await this.open(name, word, args);
    if (this.wired) await this.wire();
    return results;
  }

  /**
   * Takes a name to a fresh process of another implementation, as the first pack's README does it today: start the new one,
   * copy what the old one shows, then point the name at the new one. Only what the contract shows can be copied.
   */
  async moveTo(name: string, entry: Entry, { copy = true }: { readonly copy?: boolean } = {}) {
    const old = this.live.get(name)!;
    const shown = (await old.run(old.p.view("active" as never))) as ReadonlyArray<{
      id: number;
      text: string;
    }>;
    await old.kill();
    this.ids.set(name, `${this.ids.get(name) ?? name}-next`);
    this.pack = { ...this.pack, notes: entry };
    this.live.delete(name);
    const result = await this.open(name, "notes", {});
    if (copy)
      for (const note of shown)
        await this.live.get(name)!.tell("save", { text: note.text }, `moved-${note.id}`);
    if (this.wired && this.design === "control") await this.wire();
    return result;
  }

  /** What a process has said, as short words: `matched src/cart.ts [1]`. */
  heard(name: string): ReadonlyArray<string> {
    return said(this.dir, this.ids.get(name) ?? name).map((event) => {
      const [tag, body] = Object.entries(event)[0] as [string, any];
      if (tag === "matched")
        return `matched ${body.path} [${body.notes.map((note: any) => note.id)}]`;
      if (tag === "unavailable") return `unavailable ${body.paths}`;
      if (tag === "unmatched" || tag === "repeated") return `${tag} ${body.path}`;
      return tag;
    });
  }
  /** The last event of a process, whole. */
  last(name: string) {
    return said(this.dir, this.ids.get(name) ?? name).at(-1);
  }
  /** Waits until a process has said so many things. */
  async settled(name: string, events: number) {
    await until(() => this.heard(name).length >= events, 4000);
    return this.heard(name);
  }
  /** Waits a moment in which something could have been said, for the cases where nothing should be. */
  quiet(ms = 400) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
