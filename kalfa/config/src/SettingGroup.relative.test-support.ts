/**
 * What the laws of relative settings share (ticket 3505, C1 to C4): the generators, the two groups, the runner and the
 * oracle.
 *
 * A chain is the folders from the repo's root down to the folder the program ran in, each with a repo file that holds
 * some of the group's settings, and the user's file beside them. Every value is made from the file it sits in, so the
 * oracle names what a value must become without asking the code under test. A rig keeps what each rebase was handed.
 */
import { ConfigProvider, Effect, Exit, Layer, Option, Schema, SchemaGetter } from "effect";

import { Setting, SettingGroup } from "./index.ts";
import * as MemoryFiles from "./MemoryFiles.test-support.ts";
import { APP, folderOf, HOME, ROOT } from "./SettingGroup.nested.test-support.ts";

export { APP, folderOf, HOME, ROOT };

/** The folder the program ran in: the last of the chain. */
export const hereOf = (folders: ReadonlyArray<string>): string => folderOf(folders, folders.length);

const VERSION = "1.2.3";

// ---------------------------------------------------------------------------------------------
// The settings
// ---------------------------------------------------------------------------------------------

/** What one rebase was handed. */
interface Call {
  readonly setting: string;
  readonly value: unknown;
  readonly folder: string;
}

/** A list that a file writes as an array and a variable or a flag writes as comma-separated text. */
const Items = Schema.Union([
  Schema.Array(Schema.String),
  Schema.String.pipe(
    Schema.decodeTo(Schema.Array(Schema.String), {
      decode: SchemaGetter.transform((text: string) => text.split(",")),
      encode: SchemaGetter.transform((items: ReadonlyArray<string>) => items.join(",")),
    }),
  ),
]);

/** A list whose items are all different, so a list that holds one item twice is refused. */
const Distinct = Items.check(
  Schema.makeFilter(
    (items: ReadonlyArray<string>) => new Set(items).size === items.length || "no repeated item",
  ),
);

/** The longest text `p.short` holds. */
export const LONGEST = 8;

/**
 * A rebase of text: the folder is written after the value, so the root's folder (nothing) still changes the value, and a
 * value that was not rebased is told apart from one rebased with the root's folder.
 */
const marked = (value: string, folder: string): string => `${value}@${folder}`;

/** A rebase of a list of paths: each item is counted from the folder, as a record kind's folder is. */
const counted = (items: ReadonlyArray<string>, folder: string): ReadonlyArray<string> =>
  items.map((item) => `${folder}${item}`);

/**
 * The two groups, built on demand so a law that does not use `Setting.relative` never calls it, and the calls their
 * rebases were handed.
 */
export const rig = () => {
  const calls: Array<Call> = [];

  const one = Setting.make("p.one", Schema.String).pipe(
    Setting.withDescription("A text."),
    Setting.withDefault("none"),
    Setting.relative((value, folder) => {
      calls.push({ setting: "p.one", value, folder });

      return marked(value, folder);
    }),
  );

  const list = Setting.make("l.list", Distinct).pipe(
    Setting.withDescription("A joined list of paths."),
    Setting.withDefault([]),
    Setting.joined,
    Setting.relative((value, folder) => {
      calls.push({ setting: "l.list", value, folder });

      return counted(value, folder);
    }),
  );

  const short = Setting.make("p.short", Schema.String.check(Schema.isMaxLength(LONGEST))).pipe(
    Setting.withDescription("A short text."),
    Setting.withDefault(""),
    Setting.relative((value, folder) => {
      calls.push({ setting: "p.short", value, folder });

      return marked(value, folder);
    }),
  );

  return {
    calls,
    group: SettingGroup.make(APP, one, list),
    shortGroup: SettingGroup.make(APP, short),
  };
};

// ---------------------------------------------------------------------------------------------
// The draw
// ---------------------------------------------------------------------------------------------

const Folder = Schema.String.check(Schema.isPattern(/^[a-z]{3,6}$/u));

const distinct = Schema.makeFilter(
  (folders: ReadonlyArray<string>) => new Set(folders).size === folders.length,
);

/** Whether a file holds `p.one` and whether it holds `l.list`. */
const Held = Schema.Tuple([Schema.Boolean, Schema.Boolean]);

/** What sets both settings above the files: nothing, a flag or a variable. */
const Via = Schema.Literals(["none", "flag", "env"]);

/** Zero to three folders below the root, which of the four files hold what, the user's file, and the source above the files. */
export const Chain = Schema.Struct({
  folders: Schema.Array(Folder).check(Schema.isMaxLength(3), distinct),
  held: Schema.Array(Held).check(Schema.isMinLength(4), Schema.isMaxLength(4)),
  user: Held,
  via: Via,
});

export type Chain = typeof Chain.Type;

/** A nested file that holds `p.short`: its depth, and how long its value is, short enough alone and too long with its folder. */
export const Short = Schema.Struct({
  folders: Schema.Array(Folder).check(Schema.isMinLength(1), Schema.isMaxLength(3), distinct),
  at: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
  length: Schema.Int.check(Schema.isBetween({ minimum: 5, maximum: LONGEST })),
});

export type Short = typeof Short.Type;

/** The folder's name written before a path, from the root: nothing at the root, `a/b/` below it. */
export const prefixOf = (folders: ReadonlyArray<string>, index: number): string =>
  index === 0 ? "" : `${folders.slice(0, index).join("/")}/`;

/** The repo file of a chain at `index`: where it is and what a person reads it as. */
const placeOf = (folders: ReadonlyArray<string>, index: number) => ({
  path: `${folderOf(folders, index)}/.${APP}/${APP}.toml`,
  name: `${prefixOf(folders, index)}.${APP}/${APP}.toml`,
});

/** The name a person reads the repo file at `index` as. */
export const nameOf = (folders: ReadonlyArray<string>, index: number): string =>
  placeOf(folders, index).name;

/** What a file at `rank` writes: one text and two items. */
const textAt = (rank: number): string => `v${rank}`;

const itemsAt = (rank: number): ReadonlyArray<string> => [`i${rank}a`, `i${rank}b`];

/** What the source above the files says. */
const FLAG = { one: "flag-text", list: "f1,f2" } as const;

const ENV = { one: "env-text", list: "e1,e2" } as const;

/** The text of a repo file, and the line each setting sits on. */
const render = (
  held: readonly [boolean, boolean],
  rank: number,
): { readonly text: string; readonly lines: Readonly<Record<string, number>> } => {
  const rows: Array<string> = [];
  const lines: Record<string, number> = {};

  if (held[0]) {
    rows.push("[p]", `one = ${JSON.stringify(textAt(rank))}`);
    lines["p.one"] = rows.length;
  }

  if (held[1]) {
    rows.push("[l]", `list = ${JSON.stringify(itemsAt(rank))}`);
    lines["l.list"] = rows.length;
  }

  return { text: `${rows.join("\n")}\n`, lines };
};

/** Every file a chain holds as a disk keeps it, and the line of each setting by file name. */
export const disk = (chain: Chain) => {
  const files: Record<string, string> = {};
  const lines: Record<string, Readonly<Record<string, number>>> = {};

  chain.held.forEach((held, index) => {
    if (index > chain.folders.length || !(held[0] || held[1])) {
      return;
    }

    const where = placeOf(chain.folders, index);
    const written = render(held, index + 1);

    files[where.path] = written.text;
    lines[where.name] = written.lines;
  });

  if (chain.user[0] || chain.user[1]) {
    files[`${HOME}/.${APP}/${APP}.toml`] = render(chain.user, 0).text;
  }

  return { files, lines };
};

// ---------------------------------------------------------------------------------------------
// The oracle: what each setting must be, written from the draw.
// ---------------------------------------------------------------------------------------------

/**
 * What `p.one` must be: a flag, else a variable, each as written; else the nearest repo file's text counted from its
 * folder; else the user's, as written; else the default.
 */
export const expectedOne = (chain: Chain): string => {
  if (chain.via === "flag") {
    return FLAG.one;
  }

  if (chain.via === "env") {
    return ENV.one;
  }

  const rank = chain.held.findLastIndex((held, index) => index <= chain.folders.length && held[0]);

  return rank >= 0
    ? marked(textAt(rank + 1), prefixOf(chain.folders, rank))
    : chain.user[0]
      ? textAt(0)
      : "none";
};

/**
 * What `l.list` must be: a flag or a variable sets it whole as written; otherwise the user's items as written, then
 * each repo file's from the root, each counted from its own folder.
 */
export const expectedList = (chain: Chain): ReadonlyArray<string> => {
  if (chain.via === "flag") {
    return FLAG.list.split(",");
  }

  if (chain.via === "env") {
    return ENV.list.split(",");
  }

  return [
    ...(chain.user[1] ? itemsAt(0) : []),
    ...chain.held.flatMap((held, index) =>
      index <= chain.folders.length && held[1]
        ? counted(itemsAt(index + 1), prefixOf(chain.folders, index))
        : [],
    ),
  ];
};

// ---------------------------------------------------------------------------------------------
// The runner
// ---------------------------------------------------------------------------------------------

/** The values and origins of a start, or the error that stopped it. A flag is given as the command's handler would give it. */
export const start = <R extends ReadonlyArray<Setting.Any>>(
  group: SettingGroup.SettingGroup<"demo", R>,
  files: Readonly<Record<string, string>>,
  options: {
    readonly here: string;
    readonly env?: Readonly<Record<string, string>>;
    readonly flags?: SettingGroup.FlagValues<R>;
  },
) =>
  Effect.gen(function* () {
    const values: Record<string, unknown> = yield* group;
    const origins = yield* SettingGroup.origins(group);

    return { values, origins };
  }).pipe(
    Effect.provide(
      SettingGroup.layer(group, {
        version: VERSION,
        repo: ROOT,
        here: options.here,
        ...(options.flags === undefined ? {} : { flags: options.flags }),
      }).pipe(
        Layer.provideMerge(
          Layer.merge(
            MemoryFiles.layer({ files }),
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: { HOME, ...options.env } })),
          ),
        ),
      ),
    ),
    Effect.exit,
  );

/** What a source above the files gives for both settings, as written: a flag, a variable, or nothing. */
export const above = (via: Chain["via"]) => ({
  env: via === "env" ? { DEMO_P_ONE: ENV.one, DEMO_L_LIST: ENV.list } : {},
  flags: via === "flag" ? { "p.one": Option.some(FLAG.one), "l.list": Option.some(FLAG.list) } : {},
});

/** The value of a start that must have succeeded. */
export const succeeded = <A, E>(exit: Exit.Exit<A, E>): A => {
  if (Exit.isFailure(exit)) {
    throw new Error("the start failed");
  }

  return exit.value;
};

/** The one error a failed start holds. */
export const failure = <A>(
  exit: Exit.Exit<A, SettingGroup.SettingsError>,
): SettingGroup.SettingsError | undefined =>
  Exit.isFailure(exit)
    ? exit.cause.reasons.flatMap((reason) => (reason._tag === "Fail" ? [reason.error] : []))[0]
    : undefined;
