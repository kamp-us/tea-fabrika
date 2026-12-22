/**
 * What the laws of nested repo configuration share (ticket 3504, C1 to C10): the generators, the typed files, the group,
 * the runner and the oracle.
 *
 * A chain is the folders from the repo's root down to the folder the program ran in. Each folder may hold a repo file,
 * and the user's file may exist beside them. Every file is written from a draw of six booleans, one for each setting of
 * the group, and every value is made from where it sits, so the oracle names the file a value must have come from without
 * asking the code under test.
 */
import { Recorder } from "@kalfa/quality/vitest";
import {
  ConfigProvider,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Path,
  Schema,
  SchemaGetter,
  Scope,
  Stream,
  References,
} from "effect";
import { TestClock } from "effect/testing";

import { Setting, SettingGroup } from "./index.ts";
import * as MemoryFiles from "./MemoryFiles.test-support.ts";
import { Origin } from "./Sources.ts";

export const ROOT = "/work";

export const HOME = "/people/one";

const VERSION = "1.2.3";

export const APP = "demo";

/** The settings a draw holds, in the order a draw's six booleans name them. */
export const SLOTS = ["a.x", "a.y", "b.p", "b.q", "l.joined", "l.plain"] as const;

export type Slot = (typeof SLOTS)[number];

type Number = "a.x" | "a.y" | "b.p" | "b.q";

/** What each number is when no source sets it. */
const DEFAULTS: Readonly<Record<Number, number>> = { "a.x": 1, "a.y": 2, "b.p": 3, "b.q": 4 };

const described = Setting.withDescription("A number.");

const AX = Setting.make("a.x", Schema.Int).pipe(described, Setting.withDefault(DEFAULTS["a.x"]));

const AY = Setting.make("a.y", Schema.Int).pipe(described, Setting.withDefault(DEFAULTS["a.y"]));

const BP = Setting.make("b.p", Schema.Int).pipe(described, Setting.withDefault(DEFAULTS["b.p"]));

const BQ = Setting.make("b.q", Schema.Int).pipe(described, Setting.withDefault(DEFAULTS["b.q"]));

/** A list that a file writes as an array and a variable writes as comma-separated text. */
const Items = Schema.Union([
  Schema.Array(Schema.String),
  Schema.String.pipe(
    Schema.decodeTo(Schema.Array(Schema.String), {
      decode: SchemaGetter.transform((text: string) => text.split(",")),
      encode: SchemaGetter.transform((items: ReadonlyArray<string>) => items.join(",")),
    }),
  ),
]);

/** A list whose items are all different, so a list that holds one name twice is refused. */
const Distinct = Items.check(
  Schema.makeFilter(
    (items: ReadonlyArray<string>) => new Set(items).size === items.length || "no repeated item",
  ),
);

const plain = Setting.make("l.plain", Items).pipe(
  Setting.withDescription("A list."),
  Setting.withDefault([]),
);

const joined = (schema: typeof Items | typeof Distinct) =>
  Setting.make("l.joined", schema).pipe(
    Setting.withDescription("A joined list."),
    Setting.withDefault([]),
    Setting.joined,
  );

/** Four numbers and a list that is not joined: what a group reads where no list is joined. */
export const plainGroup = SettingGroup.make(APP, AX, AY, BP, BQ, plain);

/** The same group with a list that is joined. Built on demand, so a law that does not join never calls `Setting.joined`. */
export const joinedGroup = () => SettingGroup.make(APP, AX, AY, BP, BQ, joined(Items), plain);

/** The same, with a joined list that refuses a name it holds twice. */
export const distinctGroup = () => SettingGroup.make(APP, AX, AY, BP, BQ, joined(Distinct), plain);

/** The same group with `a.x` live, so it follows its files. */
const liveGroup = SettingGroup.make(APP, Setting.live(AX), AY, BP, BQ, plain);

// ---------------------------------------------------------------------------------------------
// The draw
// ---------------------------------------------------------------------------------------------

const Folder = Schema.String.check(Schema.isPattern(/^[a-z]{3,6}$/u));

/** Which of the six settings a file holds. */
const Held = Schema.Array(Schema.Boolean).check(Schema.isMinLength(6), Schema.isMaxLength(6));

type Held = typeof Held.Type;

const distinct = Schema.makeFilter(
  (folders: ReadonlyArray<string>) => new Set(folders).size === folders.length,
);

/** One to four files from the root down, and the user's: which settings each holds. */
export const Chain = Schema.Struct({
  folders: Schema.Array(Folder).check(Schema.isMaxLength(3), distinct),
  held: Schema.Array(Held).check(Schema.isMinLength(4), Schema.isMaxLength(4)),
  user: Held,
});

export type Chain = typeof Chain.Type;

/** For each file of a chain, the user's first and then the root's, whether its lists are written as text. */
export const Texts = Schema.Array(Schema.Boolean).check(
  Schema.isMinLength(5),
  Schema.isMaxLength(5),
);

/** The extras that write a chain's lists as text where `texts` says so: each file that holds anything, by path. */
export const texted = (chain: Chain, texts: typeof Texts.Type): Record<string, Extras> => {
  const all = filesOf(chain);

  return Object.fromEntries(
    [...all.repo, all.user]
      .filter((file) => file.held.some(Boolean))
      .map((file) => [file.path, { text: texts[file.rank] === true }]),
  );
};

/** A chain with a nested file, and a choice of which one a law breaks. */
export const Nested = Schema.Struct({
  folders: Schema.Array(Folder).check(Schema.isMinLength(1), Schema.isMaxLength(3), distinct),
  held: Schema.Array(Held).check(Schema.isMinLength(4), Schema.isMaxLength(4)),
  user: Held,
  at: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
});

export type Nested = typeof Nested.Type;

/** A file: where it is, what it is called to a person, and what it holds. */
interface Placed {
  /** 0 is the user's file, 1 the root's, then each folder below. */
  readonly rank: number;
  readonly path: string;
  readonly name: string;
  readonly held: Held;
}

/** The folder of each file of a chain, root first. */
export const folderOf = (folders: ReadonlyArray<string>, index: number): string =>
  [ROOT, ...folders.slice(0, index)].join("/");

const nameOf = (folders: ReadonlyArray<string>, index: number): string =>
  [...folders.slice(0, index), `.${APP}/${APP}.toml`].join("/");

/** The repo files of a chain, root first, then the user's. */
export const filesOf = (
  chain: Chain,
): { readonly repo: ReadonlyArray<Placed>; readonly user: Placed } => ({
  repo: Array.from({ length: chain.folders.length + 1 }, (_, index) => ({
    rank: index + 1,
    path: `${folderOf(chain.folders, index)}/.${APP}/${APP}.toml`,
    name: nameOf(chain.folders, index),
    held: chain.held[index] ?? [],
  })),
  user: {
    rank: 0,
    path: `${HOME}/.${APP}/${APP}.toml`,
    name: `~/.${APP}/${APP}.toml`,
    held: chain.user,
  },
});

/** The folder the program ran in: the last of the chain. */
export const hereOf = (chain: Chain): string => folderOf(chain.folders, chain.folders.length);

/** The value a number has in a file: its rank and its slot make it, so no two files give one. */
const valueAt = (rank: number, slot: number): number => 1000 * (rank + 1) + slot;

/** The items a list has in a file. */
const itemsAt = (rank: number, slot: number): ReadonlyArray<string> => [
  `r${rank}s${slot}a`,
  `r${rank}s${slot}b`,
];

/** What a file may say beyond holding its settings. */
interface Extras {
  /** A slot whose number is written as text, which its schema refuses. */
  readonly bad?: number;
  /** A minimum version, on the first line. */
  readonly version?: string;
  /** A name the joined list holds in this file too. */
  readonly dup?: string;
  /** Each list is written as comma-separated text, which the list schema reads, not as an array. */
  readonly text?: boolean;
}

/** A file's text, and the line each of its settings sits on. */
const render = (
  file: Placed,
  extras: Extras = {},
): { readonly text: string; readonly lines: Readonly<Record<string, number>> } => {
  const rows: Array<string> =
    extras.version === undefined ? [] : [`${APP}-version = "${extras.version}"`];
  const lines: Record<string, number> = {};

  for (const table of ["a", "b", "l"]) {
    const slots = SLOTS.flatMap((name, slot) =>
      name.startsWith(`${table}.`) && file.held[slot] ? [slot] : [],
    );

    if (slots.length === 0) {
      continue;
    }

    rows.push(`[${table}]`);

    for (const slot of slots) {
      const name = SLOTS[slot] ?? "a.x";
      const key = name.slice(2);
      const isList = table === "l";

      const items = [
        ...itemsAt(file.rank, slot),
        ...(name === "l.joined" && extras.dup !== undefined ? [extras.dup] : []),
      ];

      const raw = isList
        ? JSON.stringify(extras.text === true ? items.join(",") : items)
        : extras.bad === slot
          ? '"not a number"'
          : String(valueAt(file.rank, slot));

      rows.push(`${key} = ${raw}`);
      lines[name] = rows.length;
    }
  }

  return { text: `${rows.join("\n")}\n`, lines };
};

/** Every file of a chain as a disk holds it, with its extras by path, and the line of each setting by path. */
export const disk = (
  chain: Chain,
  extras: Readonly<Record<string, Extras>> = {},
): {
  readonly files: Record<string, string>;
  readonly lines: Record<string, Readonly<Record<string, number>>>;
} => {
  const all = filesOf(chain);
  const files: Record<string, string> = {};
  const lines: Record<string, Readonly<Record<string, number>>> = {};

  for (const file of [...all.repo, all.user]) {
    if (file.held.some(Boolean) || extras[file.path] !== undefined) {
      const written = render(file, extras[file.path]);
      files[file.path] = written.text;
      lines[file.path] = written.lines;
    }
  }

  return { files, lines };
};

// ---------------------------------------------------------------------------------------------
// The oracle: what each setting must be, written from the draw.
// ---------------------------------------------------------------------------------------------

interface Expected {
  readonly value: unknown;
  readonly origin: Origin;
}

/** Every file that holds a slot, the user's first, then the root's, then each nearer one. */
const holders = (chain: Chain, slot: number): ReadonlyArray<Placed> => {
  const all = filesOf(chain);

  return [all.user, ...all.repo].filter((file) => file.held[slot] === true);
};

/** What a slot must be: the nearest file that holds it, else the user's, else its default. A joined list is every file's items. */
export const expected = (
  chain: Chain,
  lines: Record<string, Readonly<Record<string, number>>>,
  slot: Slot,
  options: { readonly join: boolean } = { join: false },
): Expected => {
  const index = SLOTS.indexOf(slot);
  const found = holders(chain, index);
  const nearest = found.at(-1);

  const value =
    nearest === undefined
      ? slot === "l.joined" || slot === "l.plain"
        ? []
        : DEFAULTS[slot as Number]
      : slot === "l.joined" && options.join
        ? found.flatMap((file) => itemsAt(file.rank, index))
        : slot === "l.joined" || slot === "l.plain"
          ? itemsAt(nearest.rank, index)
          : valueAt(nearest.rank, index);

  return {
    value,
    origin:
      nearest === undefined
        ? Origin.cases.default.make({})
        : Origin.cases.file.make({ file: nearest.name, line: lines[nearest.path]?.[slot] ?? -1 }),
  };
};

// ---------------------------------------------------------------------------------------------
// The runner
// ---------------------------------------------------------------------------------------------

/** What a start gives: each setting's value and origin, the error when it fails, and every path the file system was asked about. */
interface Started {
  readonly exit: Exit.Exit<
    { readonly values: Record<string, unknown>; readonly origins: Record<string, Origin> },
    SettingGroup.SettingsError
  >;
  readonly reads: ReadonlyArray<string>;
}

/** Starts a group on files, with the program's run folder `here` (the repo's root when none is given). A defect is rethrown, so a law sees it as a failure of the run. */
export const start = <R extends ReadonlyArray<Setting.Any>>(
  group: SettingGroup.SettingGroup<"demo", R>,
  files: Readonly<Record<string, string>>,
  options: { readonly here?: string; readonly env?: Readonly<Record<string, string>> } = {},
) =>
  Effect.gen(function* () {
    const exit = yield* Effect.gen(function* () {
      const values: Record<string, unknown> = yield* group;
      const origins: Record<string, Origin> = yield* SettingGroup.origins(group);

      return { values, origins };
    }).pipe(
      Effect.provide(
        SettingGroup.layer(group, {
          version: VERSION,
          repo: ROOT,
          ...(options.here === undefined ? {} : { here: options.here }),
        }),
      ),
      Effect.exit,
    );

    const calls = yield* Recorder.calls(FileSystem.FileSystem);

    return {
      exit,
      reads: calls.flatMap((call) => (typeof call.args[0] === "string" ? [call.args[0]] : [])),
    } satisfies Started;
  }).pipe(
    Effect.provide(
      Layer.merge(
        Layer.merge(Recorder.layer(FileSystem.FileSystem, MemoryFiles.make({ files })), Path.layer),
        ConfigProvider.layer(ConfigProvider.fromEnv({ env: { HOME, ...options.env } })),
      ),
    ),
  );

/** The values and origins of a start that must have succeeded. */
export const succeeded = (started: Started) => {
  if (Exit.isFailure(started.exit)) {
    throw new Error(`the start failed: ${String(failure(started)?.message)}`);
  }

  return started.exit.value;
};

/** The one error a failed start holds. */
export const failure = (started: Started): SettingGroup.SettingsError | undefined =>
  Exit.isFailure(started.exit)
    ? started.exit.cause.reasons.flatMap((reason) =>
        reason._tag === "Fail" ? [reason.error] : [],
      )[0]
    : undefined;

/** The field a setting's value is read under. */
export const fieldOf = (slot: Slot): string => slot.slice(2);

// ---------------------------------------------------------------------------------------------
// A live run, for C10: the files change while the group runs.
// ---------------------------------------------------------------------------------------------

const WINDOW = 100;

const TURNS = 10;

const turns = Effect.forEach(Array.from({ length: TURNS }), () => Effect.yieldNow, {
  discard: true,
  concurrency: 1,
});

interface Rig {
  readonly disk: MemoryFiles.LiveDisk;
  readonly scope: Scope.Closeable;
  /** The value of `a.x` now. */
  readonly now: Effect.Effect<unknown>;
  /** Every value `a.x` has given, the first being the one at the start. */
  readonly seen: Array<unknown>;
}

/** Starts the live group on a disk that holds `files`, with every file's folder there. */
export const boot = Effect.fnUntraced(function* (
  files: Readonly<Record<string, string>>,
  folders: ReadonlyArray<string>,
  here: string,
) {
  const live = yield* MemoryFiles.live({
    files,
    folders: [ROOT, HOME, `${HOME}/.${APP}`, ...folders],
  });
  const scope = yield* Scope.make();

  const layer = SettingGroup.layer(liveGroup, { version: VERSION, repo: ROOT, here }).pipe(
    Layer.provideMerge(
      Layer.merge(Layer.succeed(FileSystem.FileSystem)(live.fileSystem), Path.layer),
    ),
  );

  const context = yield* Layer.buildWithScope(layer, scope).pipe(
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: { HOME } }))),
    Effect.provideService(References.MinimumLogLevel, "All"),
  );

  const values = yield* Effect.provideContext(liveGroup, context);
  const seen: Array<unknown> = [];

  yield* Stream.runForEach(values.x.changes, (value) =>
    Effect.sync(() => void seen.push(value)),
  ).pipe(Effect.forkIn(scope));

  for (let left = 1000; left > 0 && seen.length === 0; left--) {
    yield* Effect.yieldNow;
  }

  return { disk: live, scope, now: values.x, seen } satisfies Rig;
});

/** Lets every event the disk gave reach the follower, moves the clock past the quiet window, and lets it read again. */
export const flush = (rig: Rig) =>
  Effect.gen(function* () {
    for (let left = 1000; left > 0 && (yield* rig.disk.owed) > 0; left--) {
      yield* Effect.yieldNow;
    }

    yield* turns;
    yield* TestClock.adjust(WINDOW);
    yield* turns;
  });

export const close = (rig: Rig) => Scope.close(rig.scope, Exit.void);
