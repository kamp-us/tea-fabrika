/**
 * The three programs in the shape of the installed draft (`.kalfa/packs/first/` at commit dc7fd4a3), on the joined kernel:
 * Watch says one `changed { path, change }` for each file of a scan, and `change` is the commit. Two scans of one commit
 * say the same fields twice.
 *
 * Five Briefs take those messages:
 *
 * - `copy`: the draft's own. It keeps a copy of the notes, from the `kept` event of Notes.
 * - `each`: it asks for the notes at every message.
 * - `commit`: it asks once for each commit, and keeps that reading under the commit.
 * - `guess`: it asks once for each scan, and guesses where a scan begins: at a path it has seen already, or at another commit.
 * - `scan`: it asks once for each scan, and keeps that reading under the scan. For this, Watch says one more field: which scan.
 */
import { Array, Context, Effect, Schema } from "effect";

import { Command, Program, State } from "../../../candidates/joined/kalfa/index.ts";
import * as Sequence from "../../../candidates/joined/lib/Sequence.ts";
import { Note } from "../../../candidates/joined/programs/Notes.ts";
import { type Emit, events, Notebook, telling, Unavailable } from "./Brief.ts";

const Path = Schema.NonEmptyString;
const Commit = Schema.NonEmptyString;

// ---- Notes, with the draft's `kept`: the active notes, said after each line it takes.

export const NotesKept = Program.make("notes", {
  inputs: { save: { text: Schema.NonEmptyString }, archive: { id: Schema.Int } },
  events: { kept: { notes: Schema.Array(Note) } },
  views: { active: Schema.Array(Note) },
});
export const NotesKeptLayer = NotesKept.toLayer(
  Effect.gen(function* () {
    const notes = yield* State.make("notes", {
      schema: Schema.Array(Note),
      defaultValue: () => [],
    });
    const ids = yield* Sequence.make("note-ids");
    const active = Effect.map(
      State.get(notes),
      Array.filter((note) => !note.archived),
    );
    yield* NotesKept.view("active", active);
    const kept = Effect.flatMap(active, (notes) => NotesKept.emit("kept", { notes }));
    return NotesKept.of({
      save: Effect.fnUntraced(function* ({ text }) {
        yield* State.update(
          notes,
          Array.append(new Note({ id: yield* ids.next, text, archived: false })),
        );
        yield* kept;
      }),
      archive: Effect.fnUntraced(function* ({ id }) {
        yield* State.update(
          notes,
          Array.map((note) => (note.id === id ? new Note({ ...note, archived: true }) : note)),
        );
        yield* kept;
      }),
    });
  }),
);

// ---- Watch. The source is the project's, and a test gives a fake one.

export class Commits extends Context.Service<
  Commits,
  {
    readonly changes: (
      branch: string,
    ) => Effect.Effect<{ readonly change: string; readonly paths: ReadonlyArray<string> }>;
  }
>()("@kalfa/lab/replace/Commits") {}

const watching = <P extends typeof WatchFile | typeof WatchScan>(program: P, numbered: boolean) =>
  (program as typeof WatchScan).toLayer(
    Effect.gen(function* () {
      const { branch } = yield* program.args;
      const scans = yield* Sequence.make("scans");
      const look = yield* Command.make("look", {
        payload: {},
        success: Schema.Struct({ change: Commit, paths: Schema.Array(Path) }),
        run: () => Commits.use((commits) => commits.changes(branch)),
        // One step says every file of the scan, as the draft does.
        onSuccess: Effect.fnUntraced(function* ({ change, paths }) {
          const scan = yield* scans.next;
          for (const path of paths)
            yield* (program as typeof WatchScan).emit(
              "changed",
              (numbered ? { path, change, scan } : { path, change }) as never,
            );
        }),
      });
      return (program as typeof WatchScan).of({ scan: () => Command.request(look, {}) });
    }),
  );

export const WatchFile = Program.make("watch", {
  args: { branch: Schema.NonEmptyString },
  inputs: { scan: {} },
  events: { changed: { path: Path, change: Commit } },
});
export const WatchFileLayer = watching(WatchFile, false);
/** The same, and each message says which scan it is of. One field more in the contract. */
export const WatchScan = Program.make("watch", {
  args: { branch: Schema.NonEmptyString },
  inputs: { scan: {} },
  events: { changed: { path: Path, change: Commit, scan: Schema.Int } },
});
export const WatchScanLayer = watching(WatchScan, true);

// ---- Brief, four ways.

export const BriefCopy = Program.make("brief", {
  inputs: { heard: { notes: Schema.Array(Note) }, changed: { path: Path, change: Commit } },
  events,
});
export const BriefCopyLayer = BriefCopy.toLayer(
  Effect.gen(function* () {
    const notes = yield* State.make("notes", {
      schema: Schema.Array(Note),
      defaultValue: () => [],
    });
    const tell = yield* telling(BriefCopy.emit as Emit);
    return BriefCopy.of({
      heard: (kept) => State.set(notes, kept.notes),
      changed: (change) => Effect.flatMap(State.get(notes), (notes) => tell([change], notes)),
    });
  }),
);

const One = Schema.Struct({ path: Path, change: Commit });
/** A reading, and the changes that wait for it while it is on its way. */
const Reading = Schema.Struct({
  notes: Schema.optionalKey(Schema.Array(Note)),
  waiting: Schema.Array(One),
});

const asking = (emit: Emit) =>
  Effect.gen(function* () {
    const tell = yield* telling(emit);
    const readings = yield* State.family("readings", {
      schema: Reading,
      defaultValue: () => ({ waiting: [] }),
    });
    const read = yield* Command.make("read", {
      payload: { key: Schema.String },
      success: Schema.Array(Note),
      error: Unavailable,
      run: () => Notebook.use((notebook) => notebook.active),
      onSuccess: Effect.fnUntraced(function* (notes, { key }) {
        const { waiting } = yield* State.get(readings(key));
        yield* State.set(readings(key), { notes, waiting: [] });
        yield* tell(waiting, notes);
      }),
      onFailure: Effect.fnUntraced(function* (_, { key }) {
        const { waiting } = yield* State.get(readings(key));
        yield* State.set(readings(key), { waiting: [] });
        yield* emit("unavailable" as never, { paths: waiting.map(({ path }) => path) });
      }),
    });
    /** Tells a change with the reading kept under `key`, and asks for that reading if nobody has yet. */
    return Effect.fnUntraced(function* (key: string, change: typeof One.Type) {
      const { notes, waiting } = yield* State.get(readings(key));
      if (notes !== undefined) return yield* tell([change], notes);
      yield* State.set(readings(key), { waiting: [...waiting, change] });
      if (waiting.length === 0) yield* Command.request(read, { key });
    });
  });

export const BriefFile = Program.make("brief", {
  inputs: { changed: { path: Path, change: Commit } },
  events,
});
/** What `guess` has seen of the scan it thinks it is in. */
const Seen = Schema.Struct({ change: Schema.String, scan: Schema.Int, paths: Schema.Array(Path) });
export const briefFileLayer = (by: "each" | "commit" | "guess") =>
  BriefFile.toLayer(
    Effect.gen(function* () {
      const ask = yield* asking(BriefFile.emit as Emit);
      // `each`: a key of its own for every message, so every message is a reading. The counter is saved, to stay apart after a reopen.
      const messages = yield* Sequence.make("messages");
      const seen = yield* State.make("seen", {
        schema: Seen,
        defaultValue: () => ({ change: "", scan: 0, paths: [] }),
      });
      /** `guess`: a scan never names a path twice, so a path that comes again, or another commit, is taken for a new scan. */
      const guess = Effect.fnUntraced(function* ({ change, path }: typeof One.Type) {
        const now = yield* State.get(seen);
        const next =
          now.change !== change || now.paths.includes(path)
            ? { change, scan: now.scan + 1, paths: [path] }
            : { ...now, paths: [...now.paths, path] };
        yield* State.set(seen, next);
        yield* ask(`scan ${next.scan}`, { path, change });
      });
      return BriefFile.of({
        changed: ({ change, path }) =>
          by === "guess"
            ? guess({ path, change })
            : by === "commit"
              ? ask(change, { path, change })
              : Effect.flatMap(messages.next, (n) => ask(`message ${n}`, { path, change })),
      });
    }),
  );

export const BriefScan = Program.make("brief", {
  inputs: { changed: { path: Path, change: Commit, scan: Schema.Int } },
  events,
});
export const BriefScanLayer = BriefScan.toLayer(
  Effect.gen(function* () {
    const ask = yield* asking(BriefScan.emit as Emit);
    return BriefScan.of({
      changed: ({ change, path, scan }) => ask(`scan ${scan}`, { path, change }),
    });
  }),
);
